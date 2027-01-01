pub mod analyze;
pub mod blank;
pub mod cloud;
pub mod dirstatus;
pub mod dupes;
pub mod encrypt;
pub mod engine;
pub mod i18n;
pub mod indexsheet;
pub mod launch;
pub mod merge;
pub mod merge_time;
pub mod models;
pub mod originals;
pub mod naming;
pub mod order;
pub mod pagesizes;
pub mod pathsafe;
pub mod plan;
pub mod retry;
pub mod report;
pub mod sample;
pub mod space;
pub mod steps;
pub mod storefile;
pub mod thumbs;
pub mod scan;
pub mod throttle;
pub mod tray;
pub mod verify;
pub mod watch;

use i18n::{Locale, Msg};
use engine::{pdfium::PdfiumReader, qpdf::QpdfMerger, PdfMerger, PdfReader, Secret};
use merge::{LotResult, MergeRequest};
use models::{DocInfo, Plan, PlanConfig};
use order::OrderKey;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone)]
struct EngineSet {
    reader: Arc<dyn PdfReader>,
    merger: Arc<dyn PdfMerger>,
    /// Ruta esperada de qpdf.exe; se comprueba al iniciar una unión real.
    qpdf: PathBuf,
}

/// Motores disponibles, o el mensaje (en español) de por qué no lo están.
struct Engines(Result<EngineSet, String>);

impl Engines {
    fn get(&self) -> Result<EngineSet, String> {
        self.0.clone()
    }
}

#[derive(Default)]
struct Runner {
    cancel: Arc<AtomicBool>,
    pause: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

const STORES: [&str; 5] = ["history", "memory", "profiles", "settings", "watch"];

fn store_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !STORES.contains(&name) {
        return Err(Msg::new("engine.cmd.unknownStore").with("name", name).ipc());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{name}.json")))
}

#[tauri::command]
fn load_store(app: AppHandle, name: String) -> Result<Value, String> {
    let path = store_path(&app, &name)?;
    if !path.exists() {
        return Ok(Value::Null);
    }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| Msg::new("engine.cmd.storeCorrupt").with("name", &name).with("detail", e).ipc())
}

#[tauri::command]
fn save_store(app: AppHandle, name: String, data: Value) -> Result<(), String> {
    let path = store_path(&app, &name)?;
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    storefile::write_atomic(&path, &text).map_err(|e| e.to_string())
}

/// Copia `<nombre>.json` a `<nombre>.json.bak-<AAAAMMDDhhmmss>` antes de sobrescribir un almacén dañado o reparado (si existe).
#[tauri::command]
fn backup_store(app: AppHandle, name: String) -> Result<(), String> {
    let path = store_path(&app, &name)?;
    let stamp = chrono::Local::now().format("%Y%m%d%H%M%S").to_string();
    storefile::backup(&path, &stamp).map(|_| ()).map_err(|e| e.to_string())
}

/// Enlaces que no entraron: dentro de las carpetas recibidas (omitidos) o entradas explícitas hacia la red o un dispositivo (rechazadas).
#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LinksNotice {
    skipped: u32,
    rejected: u32,
}

#[tauri::command]
async fn expand_paths(app: AppHandle, paths: Vec<String>, recursive: Option<bool>) -> Result<Vec<String>, String> {
    // Sin indicarlo, las carpetas se recorren con sus subcarpetas (spec §5.1).
    let found = tauri::async_runtime::spawn_blocking(move || scan::expand_counting(&paths, recursive.unwrap_or(true)))
        .await
        .map_err(|e| e.to_string())?;
    if found.skipped_links > 0 || found.rejected_links > 0 {
        // La lista de rutas conserva su forma; los enlaces que no entraron viajan aparte para avisar (P9).
        if let Err(e) = app.emit("paths-links", LinksNotice { skipped: found.skipped_links, rejected: found.rejected_links }) {
            eprintln!("no se pudo avisar de los enlaces omitidos: {e}");
        }
    }
    Ok(found.paths)
}

#[derive(serde::Serialize, Clone)]
struct AnalyzeProgress {
    done: u32,
    total: u32,
}

#[tauri::command]
async fn analyze_pdfs(
    app: AppHandle,
    engines: State<'_, Engines>,
    paths: Vec<String>,
    passwords: HashMap<String, Secret>,
) -> Result<Vec<DocInfo>, String> {
    let reader = engines.get()?.reader;
    tauri::async_runtime::spawn_blocking(move || {
        // Como mucho 30 eventos por segundo (spec §12.5); el último siempre sale.
        let mut gate = throttle::AnalyzeGate::new();
        analyze::inspect_all(reader.as_ref(), &paths, &passwords, &mut |done, total| {
            if !gate.allow(std::time::Instant::now(), done, total) {
                return;
            }
            if let Err(e) = app.emit("analyze-progress", AnalyzeProgress { done, total }) {
                eprintln!("no se pudo emitir el progreso del análisis: {e}");
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// Aviso de cancelación de la detección de páginas en blanco en curso (spec C). Cada detección crea el suyo y cancela el anterior, así
/// una cancelación tardía nunca detiene a una detección posterior.
#[derive(Default)]
struct BlankState(std::sync::Mutex<Option<Arc<AtomicBool>>>);

/// Detecta las páginas en blanco de los documentos (solo lee). Emite `blank-progress` por documento terminado; devuelve un resultado
/// por documento, con su `error` si no se pudo medir. Cancelable con `cancel_blank`.
#[tauri::command]
async fn detect_blank_pages(
    app: AppHandle,
    engines: State<'_, Engines>,
    blank: State<'_, BlankState>,
    paths: Vec<String>,
    passwords: HashMap<String, Secret>,
    sensitivity: String,
) -> Result<Vec<blank::BlankResult>, String> {
    let reader = engines.get()?.reader;
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(previous) = blank.0.lock().map_err(|_| "estado de detección bloqueado".to_string())?.replace(Arc::clone(&cancel)) {
        previous.store(true, Ordering::SeqCst);
    }
    let sens = blank::Sensitivity::parse(&sensitivity);
    tauri::async_runtime::spawn_blocking(move || {
        let mut gate = throttle::AnalyzeGate::new();
        blank::detect_many(
            reader.as_ref(),
            &paths,
            &passwords,
            sens,
            &mut |done, total| {
                if !gate.allow(std::time::Instant::now(), done, total) {
                    return;
                }
                if let Err(e) = app.emit("blank-progress", AnalyzeProgress { done, total }) {
                    eprintln!("no se pudo emitir el progreso de páginas en blanco: {e}");
                }
            },
            &cancel,
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// Detiene la detección de páginas en blanco en curso (si la hay): termina en cuanto acaba el bloque de páginas que está midiendo.
#[tauri::command]
fn cancel_blank(blank: State<'_, BlankState>) {
    if let Ok(guard) = blank.0.lock() {
        if let Some(flag) = guard.as_ref() {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

/// Una página (desde 1) como PNG para la hoja de revisión. Va como bytes crudos; sin caché en disco (sirve también para cifrados).
#[tauri::command]
async fn render_page(engines: State<'_, Engines>, path: String, page: u32, width: u32, password: Option<Secret>) -> Result<tauri::ipc::Response, String> {
    if cloud::is_cloud_only(Path::new(&path)) {
        return Err(cloud::hint_ipc());
    }
    let reader = engines.get()?.reader;
    let rendered = tauri::async_runtime::spawn_blocking(move || blank::render_page(reader.as_ref(), Path::new(&path), password.as_ref().map(Secret::expose), page, width))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.msg().ipc())?;
    Ok(tauri::ipc::Response::new(rendered.png))
}

/// Rutas con contenido idéntico, agrupadas (spec §5.11). Solo informa: no descarta nada.
#[tauri::command]
async fn find_duplicates(paths: Vec<String>) -> Result<Vec<Vec<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || dupes::find_duplicates(&paths))
        .await
        .map_err(|e| e.to_string())
}

/// Crea los PDFs de práctica de la bienvenida en una carpeta temporal.
#[tauri::command]
async fn create_sample_pdfs(engines: State<'_, Engines>) -> Result<sample::SampleSet, String> {
    let qpdf = engines.get()?.qpdf;
    check_qpdf(&qpdf)?;
    let dir = std::env::temp_dir().join(sample::FOLDER);
    tauri::async_runtime::spawn_blocking(move || sample::create(&dir, &qpdf))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OrderedPlan {
    docs: Vec<DocInfo>,
    plan: Plan,
}

/// Miniatura PNG de la primera página (spec §5.15). Va como bytes crudos, no como lista JSON de números.
/// La contraseña solo la trae el frontend para un PDF que ya desbloqueó: con ella no se usa la caché de disco.
#[tauri::command]
async fn thumbnail(
    engines: State<'_, Engines>,
    cache: State<'_, Arc<thumbs::ThumbCache>>,
    path: String,
    width: u32,
    password: Option<Secret>,
) -> Result<tauri::ipc::Response, String> {
    if cloud::is_cloud_only(Path::new(&path)) {
        return Err(cloud::hint_ipc());
    }
    let reader = engines.get()?.reader;
    let cache = Arc::clone(&cache);
    let png = tauri::async_runtime::spawn_blocking(move || {
        thumbs::thumbnail(reader.as_ref(), &cache, Path::new(&path), width, password.as_ref().map(Secret::expose))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.msg().ipc())?;
    Ok(tauri::ipc::Response::new(png))
}

/// Metadatos del panel de detalle de un documento (spec §5.15).
#[tauri::command]
async fn document_details(engines: State<'_, Engines>, path: String, password: Option<Secret>) -> Result<thumbs::DocumentDetails, String> {
    if cloud::is_cloud_only(Path::new(&path)) {
        return Err(cloud::hint_ipc());
    }
    let reader = engines.get()?.reader;
    tauri::async_runtime::spawn_blocking(move || thumbs::document_details(reader.as_ref(), Path::new(&path), password.as_ref().map(Secret::expose)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.msg().ipc())
}

/// Tamaño `(ancho, alto)` en pt de cada página de un documento (spec F §3.3): para la vista previa «se ajustarán N de M». Solo cajas.
/// Con contraseña no se usa la caché.
#[tauri::command]
async fn page_sizes(engines: State<'_, Engines>, cache: State<'_, Arc<pagesizes::SizeCache>>, path: String, password: Option<Secret>) -> Result<Vec<(f32, f32)>, String> {
    if cloud::is_cloud_only(Path::new(&path)) {
        return Err(cloud::hint_ipc());
    }
    let reader = engines.get()?.reader;
    let cache = Arc::clone(&cache);
    tauri::async_runtime::spawn_blocking(move || pagesizes::page_sizes(reader.as_ref(), &cache, Path::new(&path), password.as_ref().map(Secret::expose)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.msg().ipc())
}

/// Contadores de la caché de miniaturas (dibujadas, aciertos, archivos y bytes en disco).
#[tauri::command]
async fn thumb_stats(cache: State<'_, Arc<thumbs::ThumbCache>>) -> Result<thumbs::CacheStats, String> {
    let cache = Arc::clone(&cache);
    tauri::async_runtime::spawn_blocking(move || cache.stats()).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn plan_lots(docs: Vec<DocInfo>, config: PlanConfig, order: OrderKey, descending: bool) -> Result<OrderedPlan, String> {
    plan_ordered(docs, config, order, descending)
}

/// Ordena, divide (modo dividir: las piezas heredan la posición del original) y arma los lotes. Con el orden manual la persona ya
/// decidió el orden: «optimizar relleno» no actúa (spec A §2.1).
fn plan_ordered(mut docs: Vec<DocInfo>, mut config: PlanConfig, order: OrderKey, descending: bool) -> Result<OrderedPlan, String> {
    config.validate()?;
    // Páginas omitidas (en blanco): un documento sin páginas que aportar queda pendiente; el orden por páginas usa las efectivas.
    plan::mark_all_blank(&mut docs);
    order::sort_docs(&mut docs, order, descending);
    if order == OrderKey::Manual {
        config.fill_lookahead = 0;
    }
    if config.split_oversized {
        docs = plan::expand_splits(&docs, &config);
    }
    let plan = plan::plan_lots(&docs, &config)?;
    Ok(OrderedPlan { docs, plan })
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Finished {
    results: Vec<LotResult>,
    cancelled: bool,
    error: Option<String>,
    /// Qué se hizo con los originales y dónde; `None` si se dejaron o no hubo nada que hacer.
    originals: Option<OriginalsSummary>,
    /// Reportes CSV escritos en el destino (spec §8.1); `None` si ningún lote se selló.
    reports: Option<report::Reports>,
    /// Identidad de la corrida (la de `MergeRequest.run_id`); la interfaz ignora los finales que no son de su corrida.
    #[serde(skip_serializing_if = "Option::is_none")]
    run_id: Option<String>,
    /// Reloj con el que se nombraron los lotes (RFC 3339): el de esta corrida o, en un reintento, el de la original (P4).
    /// La interfaz lo guarda para que un reintento repita `{fecha}` y `{hora}` y el lote conserve su nombre.
    started_at: String,
}

#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct OriginalsSummary {
    mode: merge::OriginalsMode,
    dir: String,
}

/// Ejecuta la unión sin dejar escapar un pánico del motor: siempre devuelve un `Finished`.
fn run_guarded(
    request: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(merge::Progress),
) -> Finished {
    run_guarded_at(request, merger, cancel, pause, on, chrono::Local::now())
}

/// Como `run_guarded`, con el reloj inyectado: `{fecha}`, `{hora}` y el nombre de los reportes valen lo mismo en toda la corrida.
fn run_guarded_at(
    request: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(merge::Progress),
    now: chrono::DateTime<chrono::Local>,
) -> Finished {
    let started = std::time::Instant::now();
    // Un reintento de lotes fallidos nombra con el reloj de la corrida original (P4); los reportes y el resumen, con el de ahora.
    let naming_now = request.extras.retry.as_ref().and_then(report::RetryInfo::clock).unwrap_or(now);
    // Los resultados se acumulan fuera de `catch_unwind`: un pánico no pierde los lotes ya sellados.
    let mut results = Vec::new();
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| {
        merge::run_merge_opts(request, merger, cancel, pause, &mut *on, naming_now, &mut results, &merge::RunOpts::from_env())
    }));
    let (cancelled, error, touch_originals) = match outcome {
        // Si se pidió cancelar pero ya estaban todos los lotes, no se canceló nada.
        // Los originales solo se tocan con la corrida completa: cancelar los deja intactos (spec §5.5).
        // `complete` es false solo si la cancelación cortó la corrida (con re-cortes hay más resultados que lotes del plan).
        Ok(complete) => {
            let cancelled = cancel.load(Ordering::SeqCst) && !complete;
            (cancelled, None, !cancelled)
        }
        Err(_) => (false, Some(Msg::new("engine.cmd.mergeInterrupted").render(Locale::parse(&request.extras.locale))), false),
    };
    // Las huellas se leen ANTES de mover los originales; un fallo inesperado aquí no debe impedir que la interfaz
    // reciba el resultado de los lotes.
    if !results.is_empty() {
        on(merge::progress_after(request, &results, "save"));
    }
    if request.extras.hashes {
        let _ = std::panic::catch_unwind(AssertUnwindSafe(|| report::attach_hashes(&mut results)));
    }
    let originals = if touch_originals {
        if request.originals != merge::OriginalsMode::Keep {
            on(merge::progress_after(request, &results, "originals"));
        }
        // La pausa también se respeta entre originales: el progreso se repite con `paused` mientras se espera.
        let mut snapshot = merge::progress_after(request, &results, "originals");
        std::panic::catch_unwind(AssertUnwindSafe(|| {
            originals::apply_originals_with(request, &mut results, &mut || {
                steps::wait_if_paused(pause, cancel, |p| {
                    snapshot.paused = p;
                    on(snapshot.clone());
                });
            })
        }))
            .ok()
            .flatten()
            .map(|dir| OriginalsSummary { mode: request.originals, dir: dir.to_string_lossy().into_owned() })
    } else {
        None
    };
    // Los reportes se escriben aunque se cancele o falle algo, siempre que haya al menos un lote sellado, y su
    // fallo es un aviso: nunca cambia el resultado de la unión.
    let elapsed = started.elapsed();
    if !results.is_empty() {
        on(merge::progress_after(request, &results, "reports"));
    }
    let reports = std::panic::catch_unwind(AssertUnwindSafe(|| report::write_reports(request, &results, elapsed, &now)))
        .unwrap_or_else(|_| Some(report::Reports { errors: vec![Msg::new("engine.cmd.reportsInternal").render(Locale::parse(&request.extras.locale))], ..Default::default() }));
    Finished { results, cancelled, error, originals, reports, run_id: request.run_id.clone(), started_at: naming_now.to_rfc3339() }
}

/// La carpeta de destino debe ser una ruta absoluta no vacía.
fn check_dest(dest: &Path) -> Result<(), Msg> {
    if dest.as_os_str().is_empty() {
        return Err(Msg::new("engine.cmd.destEmpty"));
    }
    if !dest.is_absolute() {
        return Err(Msg::new("engine.cmd.destRelative"));
    }
    // Recursos de red y rutas de dispositivo (`\\srv\x`, `//srv/x`, `\\.\`, `\\?\UNC\`) quedan fuera:
    // solo carpetas locales (spec §14). `\\?\C:\...` es una ruta local con prefijo verbatim.
    if pathsafe::is_remote_text(&dest.to_string_lossy(), true) {
        return Err(Msg::new("engine.cmd.destRemote"));
    }
    // Un enlace o una *junction* en el destino, o en cualquier ancestro, se acepta solo si lleva a una carpeta local (P9); la unión
    // escribe luego en el canónico y lo vuelve a comprobar antes de renombrar.
    pathsafe::resolve_for_write(dest).map_err(|m| if m.code == "engine.cmd.linkRemote" { Msg::new("engine.cmd.destRemote") } else { m })?;
    Ok(())
}

/// Valida la petición completa antes de lanzar el hilo: el frontend no es de fiar para rutas ni recuentos.
fn check_request(req: &MergeRequest) -> Result<(), String> {
    let l = Locale::parse(&req.extras.locale);
    check_dest(&req.dest).map_err(|m| m.to_ipc(l))?;
    if req.lots.is_empty() || req.lots.iter().any(|l| l.inputs.is_empty()) {
        return Err(Msg::new("engine.cmd.noLots").to_ipc(l));
    }
    for input in req.lots.iter().flat_map(|l| l.inputs.iter()) {
        // Una ruta relativa que empiece por «-» o «@» qpdf la leería como opción o archivo de argumentos.
        if !input.path.is_absolute() {
            return Err(Msg::new("engine.cmd.docRelative").to_ipc(l));
        }
        // Un documento que es un enlace (o cuelga de uno) solo se acepta si lleva a un recurso local; la red y los dispositivos, no (P9).
        // Solo los rechazos de estructura o de destino (red, dispositivo): un archivo que no se puede canonizar por permisos lo dirá su lectura.
        if input.path.exists() {
            if let Err(m) = pathsafe::resolve_local(&input.path) {
                if m.code.starts_with("engine.cmd.") {
                    return Err(m.to_ipc(l));
                }
            }
        }
        // Un archivo que desapareció pero del que se conoce tamaño y fecha lo revalida el motor: se excluye con aviso
        // (spec §13) en vez de rechazar toda la unión. Una carpeta o un archivo sin forma de revalidarlo, no.
        input.check_ranges().map_err(|m| m.to_ipc(l))?;
        let revalidated = input.size.is_some() || input.modified.is_some();
        if !input.path.is_file() && (input.path.exists() || !revalidated) {
            return Err(Msg::new("engine.cmd.docGone").with("path", input.path.display()).to_ipc(l));
        }
    }
    // La carpeta de originales solo importa si se van a copiar o mover.
    if req.originals != merge::OriginalsMode::Keep && !req.originals_dir.trim().is_empty() {
        check_dest(Path::new(req.originals_dir.trim())).map_err(|e| Msg::new("engine.cmd.originalsDir").with("detail", e.render(l)).to_ipc(l))?;
    }
    // Un reintento de lotes fallidos: intento dentro del tope y plan original coherente con los lotes que se repiten (P4).
    if let Some(r) = &req.extras.retry {
        if r.attempt == 0 || r.attempt > report::MAX_RETRY_ATTEMPTS {
            return Err(Msg::new("engine.cmd.retryInvalid").to_ipc(l));
        }
    }
    // El cifrado de salida pide al menos una clave válida (spec D); el error nunca cita la clave.
    if let Some(spec) = &req.post.encrypt {
        encrypt::validate(spec).map_err(|m| m.to_ipc(l))?;
    }
    Ok(())
}

/// qpdf.exe debe existir antes de lanzar la unión; si no, todos los lotes fallarían con un error del sistema.
fn check_qpdf(exe: &Path) -> Result<(), String> {
    if exe.is_file() {
        Ok(())
    } else {
        Err(Msg::new("engine.cmd.missingQpdf").ipc())
    }
}

/// El reporte solo se guarda como .csv y en una ruta local.
fn check_export_path(path: &str) -> Result<(), String> {
    let p = path.trim();
    if pathsafe::is_remote_text(p, false) {
        return Err(Msg::new("engine.cmd.exportRemote").ipc());
    }
    let is_csv = Path::new(p).extension().is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    if !is_csv {
        return Err(Msg::new("engine.cmd.exportCsv").ipc());
    }
    Ok(())
}

/// Valida la plantilla de nombre del lote (la UI la consulta para habilitar «Unir»).
#[tauri::command]
fn check_template(template: String, overwrite: bool) -> Result<(), String> {
    naming::validate_template(&template, overwrite)
}

#[tauri::command]
fn start_merge(app: AppHandle, state: State<Runner>, engines: State<Engines>, request: MergeRequest) -> Result<(), String> {
    check_request(&request)?;
    naming::validate_template(&request.template, request.conflict == merge::Conflict::Overwrite)?;
    let set = engines.get()?;
    check_qpdf(&set.qpdf)?;
    let merger = set.merger;
    if state.running.swap(true, Ordering::SeqCst) {
        return Err(Msg::new("engine.cmd.mergeRunning").to_ipc(Locale::parse(&request.extras.locale)));
    }
    state.cancel.store(false, Ordering::SeqCst);
    state.pause.store(false, Ordering::SeqCst);
    let (cancel, pause, running) = (state.cancel.clone(), state.pause.clone(), state.running.clone());
    std::thread::spawn(move || {
        // `cancelled` se lee dentro de run_guarded, antes de liberar `running`.
        let mut gate = throttle::MergeGate::new();
        let finished = run_guarded(&request, merger.as_ref(), &cancel, &pause, &mut |p| {
            // Como mucho 30 eventos por segundo (spec §12.5); el cambio de lote y el final siempre salen.
            if !gate.allow(std::time::Instant::now(), &p) {
                return;
            }
            if let Err(e) = app.emit("merge-progress", p) {
                eprintln!("no se pudo emitir progreso: {e}");
            }
        });
        running.store(false, Ordering::SeqCst);
        if let Err(e) = app.emit("merge-finished", finished) {
            eprintln!("no se pudo emitir el resultado final: {e}");
        }
    });
    Ok(())
}

/// Un archivo que ya existe en el destino y que la unión sobrescribiría.
#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ConflictFile {
    path: String,
    name: String,
    bytes: u64,
}

/// Los archivos del destino que la unión sobrescribiría con la política «sobrescribir»; vacío con cualquier otra política.
/// La interfaz lo consulta antes de `start_merge` para pedir confirmación (spec §5.4). Valida la petición como `start_merge`.
fn conflicts_of(request: &MergeRequest, now: &chrono::DateTime<chrono::Local>) -> Result<Vec<ConflictFile>, String> {
    check_request(request)?;
    naming::validate_template(&request.template, request.conflict == merge::Conflict::Overwrite)?;
    if request.conflict != merge::Conflict::Overwrite {
        return Ok(Vec::new());
    }
    let l = Locale::parse(&request.extras.locale);
    let targets = merge::overwrite_targets(request, now).map_err(|m| m.to_ipc(l))?;
    Ok(targets
        .into_iter()
        .map(|p| ConflictFile {
            name: p.file_name().map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
            bytes: fs::metadata(&p).map_or(0, |m| m.len()),
            path: p.to_string_lossy().into_owned(),
        })
        .collect())
}

#[tauri::command]
async fn list_conflicts(request: MergeRequest) -> Result<Vec<ConflictFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Un reintento de lotes fallidos se nombra con el reloj de la corrida original: los mismos archivos que la unión sobrescribiría.
        let now = request.extras.retry.as_ref().and_then(report::RetryInfo::clock).unwrap_or_else(chrono::Local::now);
        conflicts_of(&request, &now)
    })
        .await
        .map_err(|e| e.to_string())?
}

/// ¿Existe esta carpeta, es local y se puede escribir en ella? La interfaz lo consulta para sugerir la última carpeta usada (P2).
#[tauri::command]
async fn dir_status(path: String) -> dirstatus::DirStatus {
    tauri::async_runtime::spawn_blocking(move || dirstatus::dir_status(&path)).await.unwrap_or_default()
}

#[tauri::command]
fn cancel_merge(state: State<Runner>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Pausa o reanuda la unión; la pausa surte efecto entre lotes (el lote en curso termina).
#[tauri::command]
fn pause_merge(state: State<Runner>, paused: bool) {
    state.pause.store(paused, Ordering::SeqCst);
}

/// Guarda texto (CSV) con BOM para que Excel respete los acentos.
#[tauri::command]
fn export_text(path: String, content: String) -> Result<(), String> {
    check_export_path(&path)?;
    let target = export_target(Path::new(path.trim()))?;
    fs::write(target, format!("\u{FEFF}{content}")).map_err(|e| e.to_string())
}

/// Dónde se escribe el reporte: la carpeta se resuelve (un ancestro enlazado se sigue solo si es local) y el archivo final nunca
/// puede ser un enlace existente (no se escribe a través de él).
fn export_target(path: &Path) -> Result<PathBuf, String> {
    let (Some(parent), Some(name)) = (path.parent().filter(|p| !p.as_os_str().is_empty()), path.file_name()) else {
        return Err(Msg::new("engine.cmd.pathInvalid").ipc());
    };
    let folder = pathsafe::resolve_for_write(parent).map_err(|m| m.ipc())?;
    let target = folder.join(name);
    if fs::symlink_metadata(&target).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(Msg::new("engine.cmd.exportLink").ipc());
    }
    Ok(target)
}

/// Espacio libre (bytes) en el volumen de una carpeta, o `null` si no se puede medir. Solo lectura de metadatos del volumen.
#[tauri::command]
async fn free_space(path: String) -> Result<Option<u64>, String> {
    tauri::async_runtime::spawn_blocking(move || merge::RunOpts::from_env().space.free_bytes(Path::new(path.trim())))
        .await
        .map_err(|e| e.to_string())
}

/// ¿Cabe esta unión en el disco? La interfaz lo consulta antes de `start_merge` (que lo vuelve a comprobar lote a lote).
#[tauri::command]
async fn estimate_space(request: MergeRequest) -> Result<space::SpaceCheck, String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_request(&request)?;
        let opts = merge::RunOpts::from_env();
        Ok(space::check(opts.space.as_ref(), &space::required_bytes(&request, opts.step_pages, opts.step_bytes)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Canoniza una ruta local ya validada y le quita el prefijo verbatim `\\?\`; rechaza UNC y URLs.
fn local_canonical(p: &str, exists_msg: &str, is_kind: impl Fn(&Path) -> bool) -> Result<PathBuf, String> {
    let p = p.trim();
    if pathsafe::is_remote_text(p, false) {
        return Err(Msg::new("engine.cmd.openRemote").ipc());
    }
    let path = Path::new(p);
    if !is_kind(path) {
        return Err(Msg::new(exists_msg).ipc());
    }
    // La validación (también del canónico: un enlace a un recurso de red se rechaza) vive en `pathsafe`.
    pathsafe::resolve_local(path).map_err(|m| m.ipc())
}

/// Valida que `path` sea una carpeta local existente y devuelve su ruta canónica sin prefijo verbatim.
fn check_open_path(path: &str) -> Result<PathBuf, String> {
    local_canonical(path, "engine.cmd.folderGone", |p| p.is_dir())
}

/// Valida que `path` sea un archivo local existente (para mostrarlo en el Explorador).
fn check_reveal_path(path: &str) -> Result<PathBuf, String> {
    local_canonical(path, "engine.cmd.fileGone", |p| p.is_file())
}

/// Valida que `path` sea un PDF local existente (para abrirlo con la aplicación predeterminada) y devuelve su ruta canónica.
fn check_open_document(path: &str) -> Result<PathBuf, String> {
    let file = local_canonical(path, "engine.cmd.fileGone", |p| p.is_file())?;
    let is_pdf = file.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if is_pdf {
        Ok(file)
    } else {
        Err(Msg::new("engine.cmd.onlyPdf").ipc())
    }
}

// Abrir carpetas y PDF y mostrarlos en el Explorador lo hace el plugin oficial `tauri-plugin-opener`, pero SOLO desde Rust:
// la ventana no tiene ningún permiso `opener:*` (ver `capabilities/default.json`), así que la interfaz no puede pedirle al plugin
// que abra una ruta arbitraria. Estos comandos validan primero (local, existente, del tipo esperado; los PDF, con extensión
// `.pdf` real tras canonizar) y solo entonces llaman al plugin con la ruta canónica sin prefijo verbatim.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OpenAction {
    Open,
    Reveal,
}

/// Abre o muestra `path` (ya validada). Solo en compilaciones de depuración, si existe `VALI_OPENER_LOG`, la llamada se anota
/// en ese archivo (`open<TAB>ruta` o `reveal<TAB>ruta`) en lugar de ejecutarse: así las pruebas verifican la llamada real sin
/// abrir el Explorador. En release esta rama no existe.
fn launch_opener(app: &AppHandle, action: OpenAction, path: &Path) -> Result<(), String> {
    #[cfg(debug_assertions)]
    if let Some(log) = std::env::var_os("VALI_OPENER_LOG") {
        use std::io::Write;
        let tag = if action == OpenAction::Open { "open" } else { "reveal" };
        let mut f = fs::OpenOptions::new().create(true).append(true).open(log).map_err(|e| e.to_string())?;
        return writeln!(f, "{tag}\t{}", path.to_string_lossy()).map_err(|e| e.to_string());
    }
    use tauri_plugin_opener::OpenerExt;
    let opener = app.opener();
    match action {
        OpenAction::Open => opener.open_path(path.to_string_lossy().into_owned(), None::<&str>),
        OpenAction::Reveal => opener.reveal_item_in_dir(path),
    }
    .map_err(|e| e.to_string())
}

/// Abre una carpeta local existente en el Explorador.
#[tauri::command]
async fn open_folder(app: AppHandle, path: String) -> Result<(), String> {
    let p = check_open_path(&path)?;
    launch_opener(&app, OpenAction::Open, &p)
}

/// Abre el Explorador en la carpeta de un archivo local existente, con el archivo seleccionado.
#[tauri::command]
async fn reveal_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    let p = check_reveal_path(&path)?;
    launch_opener(&app, OpenAction::Reveal, &p)
}

/// Abre un PDF local existente con la aplicación predeterminada.
#[tauri::command]
async fn open_document(app: AppHandle, path: String) -> Result<(), String> {
    let p = check_open_document(&path)?;
    launch_opener(&app, OpenAction::Open, &p)
}

/// Ajuste «Mantener en la bandeja al cerrar» e idioma de la interfaz: crea, actualiza o quita el icono de la bandeja.
#[tauri::command]
fn set_tray_prefs(app: AppHandle, keep: bool, language: String) -> Result<tray::TrayStatus, String> {
    tray::sync(&app, keep, i18n::Locale::parse(&language))
}

/// Estado de la bandeja (ajuste conocido por Rust, icono creado, ventana visible).
#[tauri::command]
fn tray_status(app: AppHandle) -> tray::TrayStatus {
    tray::status(&app)
}

/// Ejecuta una opción del menú de la bandeja (`open` o `exit`): lo mismo que hace el clic en el menú del icono.
#[tauri::command]
fn tray_activate(app: AppHandle, action: String) -> Result<(), String> {
    match action.as_str() {
        "open" => tray::run_item(&app, "tray-open"),
        "exit" => tray::run_item(&app, "tray-exit"),
        _ => return Err(format!("opción de bandeja desconocida: {action}")),
    }
    Ok(())
}

fn build_engines(app: &AppHandle) -> Result<EngineSet, String> {
    let res = app
        .path()
        .resource_dir()
        .map_err(|e| Msg::new("engine.cmd.resourcesDir").with("detail", e).ipc())?
        .join("resources");
    let reader = PdfiumReader::new(&res)
        .map_err(|e| e.msg().ipc())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let qpdf = exe.parent().ok_or_else(|| Msg::new("engine.cmd.noExeDir").ipc())?.join("qpdf.exe");
    let reader: Arc<dyn PdfReader> = Arc::new(engine::qpdf::WithRestrictions::new(reader, qpdf.clone()));
    // PDFium es también el segundo motor con el que se verifica el PDF unido (spec H).
    Ok(EngineSet { merger: Arc::new(QpdfMerger::new(qpdf.clone()).with_reader(reader.clone())), reader, qpdf })
}

/// Lo que llegó por la línea de órdenes o desde otra ejecución, ya validado (spec E). Un solo consumo: devuelve y vacía.
#[tauri::command]
fn take_launch_request(launch: State<'_, launch::Launch>) -> launch::LaunchRequest {
    launch.take()
}

/// Una segunda ejecución entregó sus argumentos (spec E §3.2): la ventana sale al frente y, si en 300 ms no llegan más
/// ejecuciones, lo recibido se valida y se avisa a la interfaz con `launch-request` (la interfaz lo recoge con `take_launch_request`).
fn on_second_instance(app: &AppHandle, argv: Vec<String>, _cwd: String) {
    tray::restore_window(app);
    let args = argv.into_iter().skip(1).map(std::ffi::OsString::from).collect();
    if app.state::<launch::Launch>().push_raw(args, std::time::Instant::now()) {
        let app = app.clone();
        std::thread::spawn(move || deliver_launch_after_pause(&app));
    }
}

fn deliver_launch_after_pause(app: &AppHandle) {
    let state = app.state::<launch::Launch>();
    while let Some(wait) = state.remaining(std::time::Instant::now()).filter(|w| !w.is_zero()) {
        std::thread::sleep(wait);
    }
    let (raw, dropped) = state.take_raw();
    let request = launch::validate_all(raw, dropped);
    if request.is_empty() {
        return;
    }
    state.add(request);
    if let Err(e) = app.emit("launch-request", ()) {
        eprintln!("no se pudo avisar de los archivos recibidos: {e}");
    }
}

/// La instancia única se omite solo en el binario de depuración y solo si el e2e lo pide (`VALI_E2E_NO_SINGLE`): las pruebas
/// lanzan y cierran la app muchas veces y no deben entregar sus argumentos a otra ventana abierta (spec E, R-E1).
fn single_instance_enabled() -> bool {
    !(cfg!(debug_assertions) && std::env::var_os("VALI_E2E_NO_SINGLE").is_some())
}

/// Los argumentos de esta ejecución (arranque en frío): se validan antes de abrir la interfaz, que los recoge al estar lista.
fn take_startup_args(app: &tauri::App) {
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    if !args.is_empty() {
        app.state::<launch::Launch>().add(launch::validate(launch::parse_args(&args)));
    }
}

/// Estado que depende de la app ya creada: motores, cachés y los argumentos de esta ejecución.
fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Contraseñas en claro de una ejecución anterior que murió a mitad de una unión.
    engine::qpdf::ArgsFile::remove_orphans(&std::env::temp_dir(), std::time::Duration::from_secs(3600));
    // Si faltan los motores la app arranca igual; los comandos devuelven el error.
    let engines = build_engines(app.handle());
    if let Err(e) = &engines {
        eprintln!("motores PDF no disponibles: {e}");
    }
    app.manage(Engines(engines));
    // Caché de miniaturas (spec §12.6): en la carpeta de datos de la app, con tope de 500 MB.
    let thumbs_dir = app.path().app_data_dir().map_or_else(|_| std::env::temp_dir().join("vali-thumbs"), |d| d.join("thumbs"));
    app.manage(Arc::new(thumbs::ThumbCache::new(thumbs_dir, thumbs::DEFAULT_LIMIT)));
    app.manage(Arc::new(pagesizes::SizeCache::default()));
    take_startup_args(app);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // Primera de la cadena (requisito del plugin): una segunda ejecución entrega sus argumentos y termina antes de montar nada.
    if single_instance_enabled() {
        builder = builder.plugin(tauri_plugin_single_instance::init(on_second_instance));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Runner::default())
        .manage(BlankState::default())
        .manage(tray::TrayState::default())
        .manage(launch::Launch::default())
        .manage(watch::commands::Watch::default())
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => tray::on_close_requested(window, api),
                // La ventana se cerró de verdad: el hilo de la vigilancia se detiene limpio (spec G §3.1).
                tauri::WindowEvent::Destroyed => window.app_handle().state::<watch::commands::Watch>().stop_all(),
                _ => {}
            }
        })
        .setup(setup_app)
        .invoke_handler(tauri::generate_handler![
            load_store, save_store, backup_store, expand_paths, analyze_pdfs, find_duplicates, plan_lots, start_merge, list_conflicts, cancel_merge, pause_merge, export_text, free_space, estimate_space,
            open_folder, reveal_in_folder, open_document, check_template, create_sample_pdfs, thumbnail, document_details, page_sizes, thumb_stats, detect_blank_pages, cancel_blank, render_page,
            set_tray_prefs, tray_status, tray_activate, dir_status, take_launch_request,
            watch::commands::watch_start, watch::commands::watch_stop, watch::commands::watch_ack, watch::commands::watch_status,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| eprintln!("error al iniciar la aplicación: {e}"));
}

#[cfg(test)]
mod tests {
    use super::*;
    /// El texto en español de un error de comando (viaja como JSON con código).
    fn es(e: String) -> String {
        Msg::from_err(e).render(Locale::Es)
    }
    use crate::engine::{EngineError, FakeMerger, MergeInput};
    use crate::merge::{Conflict, LotJob, Layout};

    struct Panicking;
    impl PdfMerger for Panicking {
        fn merge(&self, _: &[MergeInput], _: &Path) -> Result<u32, EngineError> {
            panic!("fallo simulado del motor");
        }
    }

    fn request(dest: &Path) -> MergeRequest {
        let input = MergeInput { path: "a.pdf".into(), password: None, pages: 3, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
        MergeRequest {
            lots: vec![LotJob { n: 1, inputs: vec![input], first: "a".into(), last: "a".into(), folder: String::new() }],
            dest: dest.to_path_buf(),
            template: "Lote_{n:3}_p{paginas}".into(),
            layout: Layout::Flat,
            conflict: Conflict::Rename,
            originals: Default::default(),
            originals_dir: String::new(),
            bookmarks: false,
            run_id: None,
            post: Default::default(),
            extras: Default::default(),
        }
    }

    fn plan_doc(name: &str, pages: u32) -> DocInfo {
        DocInfo { path: format!("C:/x/{name}"), name: name.into(), size: u64::from(pages) * 10, pages: Some(pages), status: models::DocStatus::Ok, modified: 0, created: 0, read_only: false, piece: None, omit_pages: Vec::new(), features: Default::default() }
    }

    fn plan_config(split: bool, k: u32) -> PlanConfig {
        PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: split, fill_lookahead: k }
    }

    #[test]
    fn the_watched_folder_has_its_own_store_and_unknown_names_are_not_stores() {
        // `watch.json` (spec G §3.2): configuración, huellas procesadas y registro de ejecuciones automáticas.
        assert!(STORES.contains(&"watch") && STORES.contains(&"memory"));
        assert!(!STORES.contains(&"../watch") && !STORES.contains(&"secrets"));
    }

    #[test]
    fn manual_order_disables_lookahead() {
        let docs: Vec<_> = [("a.pdf", 30), ("b.pdf", 30), ("c.pdf", 15), ("d.pdf", 20)].iter().map(|(n, p)| plan_doc(n, *p)).collect();
        let sorted = plan_ordered(docs.clone(), plan_config(false, 5), OrderKey::Name, false).unwrap();
        assert_eq!(sorted.plan.lots.len(), 2, "con un orden automático sí optimiza");
        let manual = plan_ordered(docs.clone(), plan_config(false, 5), OrderKey::Manual, false).unwrap();
        let off = plan_ordered(docs, plan_config(false, 0), OrderKey::Manual, false).unwrap();
        assert_eq!(manual.plan, off.plan);
        assert_eq!(manual.plan.lots.len(), 3);
    }

    #[test]
    fn splitting_happens_after_sorting_and_before_planning() {
        let docs = vec![plan_doc("z.pdf", 10), plan_doc("a.pdf", 120)];
        let o = plan_ordered(docs, plan_config(true, 0), OrderKey::Name, false).unwrap();
        let names: Vec<_> = o.docs.iter().map(|d| d.name.as_str()).collect();
        assert_eq!(names, vec!["a_parte1.pdf", "a_parte2.pdf", "a_parte3.pdf", "z.pdf"]);
        assert_eq!(o.plan.stats.exceeds, 0);
        let off = plan_ordered(vec![plan_doc("a.pdf", 120)], plan_config(false, 0), OrderKey::Name, false).unwrap();
        assert!(off.docs[0].piece.is_none() && off.plan.stats.exceeds == 1, "apagado: como siempre");
    }

    #[test]
    fn panic_in_engine_yields_error_result() {
        let t = tempfile::tempdir().unwrap();
        let f = run_guarded(&request(t.path()), &Panicking, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(f.results.is_empty());
        assert!(!f.cancelled);
        assert!(f.error.is_some());
    }

    fn existing_pdf(dir: &Path, name: &str) -> PathBuf {
        let p = dir.join(name);
        fs::write(&p, b"%PDF-1.4").unwrap();
        p
    }

    fn valid_request(t: &Path) -> MergeRequest {
        let mut r = request(&t.join("salida"));
        r.lots[0].inputs[0].path = existing_pdf(t, "a.pdf");
        r
    }

    #[test]
    fn check_request_accepts_a_valid_request() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(check_request(&valid_request(t.path())), Ok(()));
    }

    #[test]
    fn a_rejected_request_travels_as_a_code_and_its_text_follows_the_language_of_the_request() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.lots.clear();
        let v: serde_json::Value = serde_json::from_str(&check_request(&r).unwrap_err()).unwrap();
        assert_eq!((v["code"].as_str(), v["text"].as_str()), (Some("engine.cmd.noLots"), Some("No hay lotes que unir.")));
        r.extras.locale = "en".into();
        let v: serde_json::Value = serde_json::from_str(&check_request(&r).unwrap_err()).unwrap();
        assert_eq!(v["text"], "There are no batches to merge.");
        r.dest = PathBuf::new();
        assert!(check_request(&r).unwrap_err().contains("Choose a folder under"));
    }

    #[test]
    fn check_request_rejects_network_and_device_destinations() {
        let t = tempfile::tempdir().unwrap();
        for bad in [r"\\srv\comparte\x", "//srv/comparte/x", r"\\.\C:\x", r"\\?\UNC\srv\comparte\x"] {
            let mut r = valid_request(t.path());
            r.dest = PathBuf::from(bad);
            assert!(check_request(&r).is_err(), "debería rechazar {bad}");
        }
        // Una ruta local con prefijo verbatim sí es local.
        let mut r = valid_request(t.path());
        r.dest = PathBuf::from(format!(r"\\?\{}", t.path().join("salida").display()));
        assert_eq!(check_request(&r), Ok(()));
    }

    #[test]
    fn list_conflicts_names_the_files_an_overwrite_would_replace_and_nothing_else() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.conflict = Conflict::Overwrite;
        let now = fixed_now();
        assert_eq!(conflicts_of(&r, &now), Ok(vec![]), "el destino aún no existe");
        fs::create_dir_all(&r.dest).unwrap();
        fs::write(r.dest.join("Lote_001_p3.pdf"), b"viejo-contenido").unwrap();
        fs::write(r.dest.join("Otro.pdf"), b"x").unwrap();
        let found = conflicts_of(&r, &now).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].name.as_str(), found[0].bytes), ("Lote_001_p3.pdf", 15));
        assert!(Path::new(&found[0].path).is_absolute());
        for other in [Conflict::Rename, Conflict::Skip] {
            r.conflict = other;
            assert_eq!(conflicts_of(&r, &now), Ok(vec![]), "solo «sobrescribir» pisa archivos");
        }
    }

    #[test]
    fn list_conflicts_validates_the_request_like_start_merge() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.conflict = Conflict::Overwrite;
        r.dest = PathBuf::from("//srv/x");
        assert!(conflicts_of(&r, &fixed_now()).is_err());
        let mut r = valid_request(t.path());
        r.conflict = Conflict::Overwrite;
        r.lots.clear();
        assert!(conflicts_of(&r, &fixed_now()).is_err());
        let mut r = valid_request(t.path());
        r.conflict = Conflict::Overwrite;
        r.template = "{n:3".into();
        assert!(conflicts_of(&r, &fixed_now()).is_err());
    }

    #[test]
    fn check_request_validates_the_page_ranges_of_every_input() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.lots[0].inputs[0].pages = 10;
        r.lots[0].inputs[0].ranges = vec![engine::PageRange { from: 2, to: 4 }];
        assert_eq!(check_request(&r), Ok(()));
        r.lots[0].inputs[0].ranges = vec![engine::PageRange { from: 2, to: 11 }];
        assert_eq!(Msg::from_err(check_request(&r).unwrap_err()).code, "engine.cmd.badRanges");
        r.lots[0].inputs[0].ranges = vec![engine::PageRange { from: 5, to: 6 }, engine::PageRange { from: 2, to: 3 }];
        assert!(check_request(&r).is_err());
    }

    #[test]
    fn a_finished_run_echoes_the_run_id_and_omits_it_without_one() {
        let t = tempfile::tempdir().unwrap();
        let mut r = request(&t.path().join("salida"));
        let f = run_guarded(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(!serde_json::to_string(&f).unwrap().contains("runId"));
        r.run_id = Some("corrida-7".into());
        let f = run_guarded(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(serde_json::to_string(&f).unwrap().contains(r#""runId":"corrida-7""#));
    }

    #[test]
    fn check_request_rejects_a_request_without_lots() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.lots.clear();
        assert!(check_request(&r).is_err());
        let mut r = valid_request(t.path());
        r.lots[0].inputs.clear();
        assert!(check_request(&r).is_err());
    }

    #[test]
    fn check_request_requires_absolute_existing_inputs() {
        let t = tempfile::tempdir().unwrap();
        // Relativa (y, de empezar por «-», qpdf la leería como opción).
        let mut r = valid_request(t.path());
        r.lots[0].inputs[0].path = PathBuf::from("-x.pdf");
        assert!(check_request(&r).is_err());
        // Absoluta pero inexistente.
        let mut r = valid_request(t.path());
        r.lots[0].inputs[0].path = t.path().join("no-esta.pdf");
        assert!(check_request(&r).is_err());
        // Una carpeta no es un PDF.
        let mut r = valid_request(t.path());
        r.lots[0].inputs[0].path = t.path().to_path_buf();
        assert!(check_request(&r).is_err());
    }

    #[test]
    fn check_request_lets_a_vanished_analyzed_document_reach_the_revalidation() {
        // El análisis conoce tamaño y fecha: si el archivo desaparece, el motor lo excluye con aviso en vez de rechazar todo.
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.lots[0].inputs[0].size = Some(10);
        r.lots[0].inputs[0].modified = Some(1);
        r.lots[0].inputs[0].path = t.path().join("se-fue.pdf");
        assert_eq!(check_request(&r), Ok(()));
        // Una carpeta nunca es un documento, aunque traiga tamaño y fecha.
        r.lots[0].inputs[0].path = t.path().to_path_buf();
        assert!(check_request(&r).is_err());
    }

    #[test]
    fn a_panic_keeps_the_lots_already_sealed_and_leaves_no_part_file() {
        struct PanicOnSecond(std::sync::atomic::AtomicU32);
        impl PdfMerger for PanicOnSecond {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                    return FakeMerger.merge(i, o);
                }
                fs::write(o, b"a medias").unwrap();
                panic!("fallo simulado del motor");
            }
        }
        let t = tempfile::tempdir().unwrap();
        let mut r = request(t.path());
        r.lots.push(LotJob {
            n: 2,
            inputs: vec![MergeInput { path: "b.pdf".into(), password: None, pages: 4, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }],
            first: "b".into(),
            last: "b".into(),
            folder: String::new(),
        });
        let f = run_guarded(&r, &PanicOnSecond(Default::default()), &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(f.error.is_some());
        assert_eq!(f.results.len(), 1, "el lote 1 ya estaba sellado en disco y debe informarse");
        assert_eq!(f.results[0].status, merge::LotStatus::Sealed);
        let mut names: Vec<String> = fs::read_dir(t.path()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        // El reporte del lote que sí se selló también queda escrito; del que entró en pánico no queda ningún .part.
        assert_eq!(names.len(), 2, "{names:?}");
        assert_eq!(names[0], "Lote_001_p3.pdf");
        assert!(names[1].starts_with("Reporte_") && names[1].ends_with(".csv"), "{names:?}");
    }

    #[test]
    fn normal_run_has_no_error() {
        let t = tempfile::tempdir().unwrap();
        let f = run_guarded(&request(t.path()), &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(f.error.is_none());
        assert_eq!(f.results.len(), 1);
    }

    #[test]
    fn a_finished_run_announces_the_closing_phases_after_the_last_lot() {
        let t = tempfile::tempdir().unwrap();
        let mut phases: Vec<String> = Vec::new();
        run_guarded(&request(t.path()), &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |p| phases.push(p.phase));
        phases.dedup();
        assert_eq!(phases, ["analyze", "group", "merge", "seal", "save", "reports"]);
    }

    #[test]
    fn cancel_after_the_last_lot_is_not_a_cancellation() {
        struct CancelOnMerge<'a>(&'a AtomicBool);
        impl PdfMerger for CancelOnMerge<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.0.store(true, Ordering::SeqCst);
                FakeMerger.merge(i, o)
            }
        }
        let t = tempfile::tempdir().unwrap();
        let cancel = AtomicBool::new(false);
        let f = run_guarded(&request(t.path()), &CancelOnMerge(&cancel), &cancel, &AtomicBool::new(false), &mut |_| {});
        assert_eq!(f.results.len(), 1);
        assert!(!f.cancelled);
    }

    #[test]
    fn cancel_before_finishing_all_lots_is_a_cancellation() {
        let t = tempfile::tempdir().unwrap();
        let f = run_guarded(&request(t.path()), &FakeMerger, &AtomicBool::new(true), &AtomicBool::new(false), &mut |_| {});
        assert!(f.results.is_empty());
        assert!(f.cancelled);
    }

    /// Dos lotes de un documento real cada uno, en una carpeta de entrada propia.
    fn two_lot_request(t: &Path, mode: merge::OriginalsMode) -> (MergeRequest, [PathBuf; 2]) {
        let inp = t.join("in");
        fs::create_dir_all(&inp).unwrap();
        let (a, b) = (inp.join("a.pdf"), inp.join("b.pdf"));
        fs::write(&a, b"%PDF-1.4 A").unwrap();
        fs::write(&b, b"%PDF-1.4 B").unwrap();
        let mut r = request(&t.join("salida"));
        let job = |n: u32, p: &Path| LotJob {
            n,
            inputs: vec![MergeInput { path: p.to_path_buf(), password: None, pages: 2, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }],
            first: "x".into(),
            last: "x".into(),
            folder: String::new(),
        };
        r.lots = vec![job(1, &a), job(2, &b)];
        r.originals = mode;
        (r, [a, b])
    }

    #[test]
    fn a_finished_run_moves_the_originals_of_sealed_lots_and_says_where() {
        let t = tempfile::tempdir().unwrap();
        let (r, [a, b]) = two_lot_request(t.path(), merge::OriginalsMode::Move);
        let f = run_guarded(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(!a.exists() && !b.exists());
        assert!(t.path().join("salida").join("Procesados").join("a.pdf").exists());
        let o = f.originals.expect("resumen de originales");
        assert_eq!(o.mode, merge::OriginalsMode::Move);
        assert_eq!(PathBuf::from(&o.dir), t.path().join("salida").join("Procesados"));
        assert!(f.results.iter().all(|l| l.docs[0].original.as_ref().is_some_and(|x| x.error.is_none())));
    }

    #[test]
    fn a_cancelled_run_touches_no_original_not_even_of_sealed_lots() {
        struct CancelAfterFirst<'a>(&'a AtomicBool);
        impl PdfMerger for CancelAfterFirst<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.0.store(true, Ordering::SeqCst);
                FakeMerger.merge(i, o)
            }
        }
        let t = tempfile::tempdir().unwrap();
        let (r, [a, b]) = two_lot_request(t.path(), merge::OriginalsMode::Move);
        let cancel = AtomicBool::new(false);
        let f = run_guarded(&r, &CancelAfterFirst(&cancel), &cancel, &AtomicBool::new(false), &mut |_| {});
        assert!(f.cancelled && f.results.len() == 1);
        assert!(a.exists() && b.exists(), "cancelar deja los originales intactos (spec §5.5)");
        assert!(f.originals.is_none() && !t.path().join("salida").join("Procesados").exists());
    }

    #[test]
    fn an_internal_error_touches_no_original() {
        let t = tempfile::tempdir().unwrap();
        let (r, [a, b]) = two_lot_request(t.path(), merge::OriginalsMode::Move);
        let f = run_guarded(&r, &Panicking, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(f.error.is_some() && a.exists() && b.exists() && f.originals.is_none());
    }

    #[test]
    fn keep_reports_no_originals_summary() {
        let t = tempfile::tempdir().unwrap();
        let (r, [a, _]) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        let f = run_guarded(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {});
        assert!(f.originals.is_none() && a.exists());
    }

    fn fixed_now() -> chrono::DateTime<chrono::Local> {
        use chrono::TimeZone;
        chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap()
    }

    fn read_csv(p: &Path) -> String {
        let bytes = fs::read(p).unwrap();
        assert_eq!(&bytes[..3], [0xEF, 0xBB, 0xBF], "BOM");
        String::from_utf8(bytes[3..].to_vec()).unwrap()
    }

    #[test]
    fn a_finished_run_writes_the_report_in_the_destination_and_says_where() {
        let t = tempfile::tempdir().unwrap();
        let (r, _) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        let f = run_guarded_at(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        let rep = f.reports.expect("hay lotes sellados");
        assert!(rep.errors.is_empty(), "{rep:?}");
        let path = t.path().join("salida").join("Reporte_2026-12-08_09-05.csv");
        assert_eq!(rep.files.iter().map(|x| PathBuf::from(&x.path)).collect::<Vec<_>>(), vec![path.clone()]);
        let text = read_csv(&path);
        assert_eq!(text.lines().count(), 3, "cabecera y una fila por documento: {text}");
        assert!(text.contains("\"a.pdf\"") && text.contains("\"b.pdf\"") && text.contains("\"Sellado\""));
    }

    #[test]
    fn hashes_are_taken_before_the_originals_move_and_only_when_asked() {
        let t = tempfile::tempdir().unwrap();
        let (mut r, [a, _]) = two_lot_request(t.path(), merge::OriginalsMode::Move);
        let want = dupes::sha256_hex(&a).unwrap();
        r.extras.hashes = true;
        let f = run_guarded_at(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(!a.exists(), "el original se movió");
        assert_eq!(f.results[0].docs[0].sha256.as_deref(), Some(want.as_str()), "la huella es del contenido original");
        let text = read_csv(&t.path().join("salida").join("Reporte_2026-12-08_09-05.csv"));
        assert!(text.contains(&want), "la huella va en el reporte");
        assert!(text.contains("Procesados"), "y el destino del original");

        let t = tempfile::tempdir().unwrap();
        let (r, _) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        let f = run_guarded_at(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(f.results.iter().flat_map(|l| &l.docs).all(|d| d.sha256.is_none()), "sin «Verificar duplicados» no se calcula nada");
    }

    #[test]
    fn pending_documents_go_to_their_own_file_with_path_and_cause() {
        let t = tempfile::tempdir().unwrap();
        let (mut r, _) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        r.extras.left_out = vec![report::LeftOut { path: r"C:inclave.pdf".into(), name: "clave.pdf".into(), status: models::DocStatus::NeedsPassword }];
        let f = run_guarded_at(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert_eq!(f.reports.unwrap().files.len(), 2);
        let pending = read_csv(&t.path().join("salida").join("Pendientes_2026-12-08_09-05.csv"));
        assert!(pending.contains(r"C:inclave.pdf") && pending.contains("Necesita contraseña"), "{pending}");
        let main = read_csv(&t.path().join("salida").join("Reporte_2026-12-08_09-05.csv"));
        assert!(main.contains("Protegido: no se unió") && !main.contains(r"C:inclave.pdf"), "el reporte principal no lleva la ruta del pendiente");
    }

    #[test]
    fn a_report_that_cannot_be_written_is_only_a_warning_and_the_lots_stay_sealed() {
        let t = tempfile::tempdir().unwrap();
        let (r, _) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        // Una carpeta con el nombre del reporte impide crearlo; los lotes se sellan igual.
        fs::create_dir_all(t.path().join("salida").join("Reporte_2026-12-08_09-05.csv")).unwrap();
        let f = run_guarded_at(&r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(f.error.is_none() && !f.cancelled);
        assert!(f.results.iter().all(|l| l.status == merge::LotStatus::Sealed));
        let rep = f.reports.unwrap();
        assert_eq!(rep.errors.len(), 1, "{rep:?}");
        assert!(rep.files.is_empty());
    }

    #[test]
    fn a_run_with_no_sealed_lot_writes_no_reports() {
        let t = tempfile::tempdir().unwrap();
        let f = run_guarded_at(&request(t.path()), &Panicking, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(f.reports.is_none());
        assert!(fs::read_dir(t.path()).unwrap().next().is_none());
    }

    #[test]
    fn cancelling_after_a_sealed_lot_still_leaves_its_report_and_touches_no_original() {
        struct CancelAfterFirst<'a>(&'a AtomicBool);
        impl PdfMerger for CancelAfterFirst<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.0.store(true, Ordering::SeqCst);
                FakeMerger.merge(i, o)
            }
        }
        let t = tempfile::tempdir().unwrap();
        let (r, [a, _]) = two_lot_request(t.path(), merge::OriginalsMode::Move);
        let cancel = AtomicBool::new(false);
        let f = run_guarded_at(&r, &CancelAfterFirst(&cancel), &cancel, &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(f.cancelled && a.exists());
        let text = read_csv(&t.path().join("salida").join("Reporte_2026-12-08_09-05.csv"));
        assert_eq!(text.lines().count(), 2, "solo el lote sellado: {text}");
    }

    #[test]
    fn an_internal_error_after_a_sealed_lot_keeps_the_error_and_still_writes_the_report() {
        struct PanicOnSecond(std::sync::atomic::AtomicU32);
        impl PdfMerger for PanicOnSecond {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                    return FakeMerger.merge(i, o);
                }
                panic!("fallo simulado del motor");
            }
        }
        let t = tempfile::tempdir().unwrap();
        let (r, _) = two_lot_request(t.path(), merge::OriginalsMode::Keep);
        let f = run_guarded_at(&r, &PanicOnSecond(Default::default()), &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, fixed_now());
        assert!(f.error.is_some());
        assert_eq!(f.reports.unwrap().files.len(), 1);
    }

    #[test]
    fn check_request_rejects_a_network_originals_folder_only_when_it_is_used() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.originals_dir = "//srv/comparte/x".into();
        assert_eq!(check_request(&r), Ok(()), "con «dejar» la carpeta no se usa");
        r.originals = merge::OriginalsMode::Move;
        assert!(check_request(&r).is_err());
        r.originals_dir = "relativa".into();
        assert!(check_request(&r).is_err());
        r.originals_dir = t.path().join("Procesados").to_string_lossy().into_owned();
        assert_eq!(check_request(&r), Ok(()));
    }

    #[test]
    fn dest_must_be_absolute_and_not_empty() {
        assert!(check_dest(Path::new("")).is_err());
        assert!(check_dest(Path::new("relativa/carpeta")).is_err());
        let t = tempfile::tempdir().unwrap();
        assert!(check_dest(t.path()).is_ok());
    }

    #[test]
    fn qpdf_must_exist() {
        let t = tempfile::tempdir().unwrap();
        let exe = t.path().join("qpdf.exe");
        assert!(check_qpdf(&exe).unwrap_err().contains("qpdf"));
        fs::write(&exe, b"x").unwrap();
        assert!(check_qpdf(&exe).is_ok());
    }

    #[test]
    fn export_path_must_be_a_local_csv() {
        assert!(check_export_path(r"C:\datos\reporte.csv").is_ok());
        assert!(check_export_path(r"C:\datos\REPORTE.CSV").is_ok());
        assert!(check_export_path(r"C:\datos\reporte.txt").is_err());
        assert!(check_export_path(r"C:\Windows\system.ini").is_err());
        assert!(check_export_path(r"C:\datos\reporte").is_err());
        assert!(check_export_path(r"\\servidor\share\r.csv").is_err());
        assert!(check_export_path("//servidor/share/r.csv").is_err());
    }

    #[test]
    fn open_path_rejects_unc_and_urls() {
        assert!(check_open_path(r"\\servidor\share").is_err());
        assert!(check_open_path("//servidor/share").is_err());
        assert!(check_open_path("https://ejemplo.com/x").is_err());
    }

    #[test]
    fn open_path_rejects_files_and_accepts_dirs() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a.pdf");
        fs::write(&f, b"x").unwrap();
        assert!(check_open_path(&f.to_string_lossy()).is_err());
        let ok = check_open_path(&t.path().to_string_lossy()).unwrap();
        assert!(ok.is_dir());
        assert!(!ok.to_string_lossy().starts_with(r"\\?\"));
    }

    #[test]
    fn reveal_path_rejects_unc_urls_dirs_and_missing() {
        assert!(check_reveal_path(r"\\servidor\share\a.pdf").is_err());
        assert!(check_reveal_path("//servidor/share/a.pdf").is_err());
        assert!(check_reveal_path("https://ejemplo.com/a.pdf").is_err());
        let t = tempfile::tempdir().unwrap();
        assert!(check_reveal_path(&t.path().to_string_lossy()).is_err(), "una carpeta no es un archivo");
        assert!(check_reveal_path(&t.path().join("no-existe.pdf").to_string_lossy()).is_err());
    }

    #[test]
    fn reveal_path_accepts_files_without_verbatim_prefix() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a b.pdf");
        fs::write(&f, b"x").unwrap();
        let ok = check_reveal_path(&f.to_string_lossy()).unwrap();
        assert!(ok.is_file());
        assert!(!ok.to_string_lossy().starts_with(r"\\?\"));
    }

    #[test]
    fn open_document_rejects_unc_urls_folders_non_pdf_and_missing() {
        assert_eq!(es(check_open_document(r"\\servidor\share\a.pdf").unwrap_err()), "Solo se pueden abrir rutas locales");
        assert!(check_open_document("//servidor/share/a.pdf").is_err());
        assert!(check_open_document("https://ejemplo.com/a.pdf").is_err());
        assert!(check_open_document("file:///C:/a.pdf").is_err());
        let t = tempfile::tempdir().unwrap();
        assert!(check_open_document(&t.path().to_string_lossy()).is_err(), "una carpeta no es un PDF");
        assert_eq!(es(check_open_document(&t.path().join("no-existe.pdf").to_string_lossy()).unwrap_err()), "El archivo ya no existe");
        let exe = t.path().join("programa.exe");
        fs::write(&exe, b"MZ").unwrap();
        assert_eq!(es(check_open_document(&exe.to_string_lossy()).unwrap_err()), "Solo se pueden abrir PDF locales");
        let sin = t.path().join("sinextension");
        fs::write(&sin, b"x").unwrap();
        assert!(check_open_document(&sin.to_string_lossy()).is_err());
        let falsa = t.path().join("a.pdf.exe");
        fs::write(&falsa, b"x").unwrap();
        assert!(check_open_document(&falsa.to_string_lossy()).is_err(), "la extensión que cuenta es la última");
    }

    #[test]
    fn open_document_accepts_pdf_in_any_case_without_verbatim_prefix() {
        let t = tempfile::tempdir().unwrap();
        for name in ["a.pdf", "B.PDF", "c d (1).Pdf"] {
            let f = t.path().join(name);
            fs::write(&f, b"%PDF-").unwrap();
            let ok = check_open_document(&f.to_string_lossy()).unwrap();
            assert!(ok.is_file());
            assert!(!ok.to_string_lossy().starts_with(r"\?\"));
        }
    }

    #[test]
    fn open_document_rejects_every_non_pdf_even_if_it_exists() {
        let t = tempfile::tempdir().unwrap();
        // Una lista de bloqueo se queda corta (.msc, .rdp, .inf, .gadget, .settingcontent-ms, .library-ms, .xll...): aquí solo vale .pdf.
        for name in [
            "a.exe", "a.EXE", "a.msc", "a.rdp", "a.inf", "a.lnk", "a.gadget", "a.settingcontent-ms", "a.library-ms", "a.xll", "a.bat", "a.cmd", "a.ps1", "a.js", "a.hta", "a.url", "a.pdf.exe",
            "a.pdf.lnk", "a.pdf.", "a", "a.pdfx", "a.pdf.msc",
        ] {
            let f = t.path().join(name);
            // En Windows «a.pdf.» se normaliza a «a.pdf»; lo que se prueba es lo que acabe existiendo.
            if fs::write(&f, b"x").is_err() {
                continue;
            }
            let r = check_open_document(&f.to_string_lossy());
            if name == "a.pdf." {
                if let Ok(p) = r {
                    assert!(p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")));
                }
            } else {
                assert_eq!(es(r.unwrap_err()), "Solo se pueden abrir PDF locales", "{name} debe rechazarse");
            }
        }
        // La extensión que cuenta es la última, tras canonizar: un flujo alterno o un nombre corto no la cambian.
        let exe = t.path().join("real.exe");
        fs::write(&exe, b"x").unwrap();
        assert!(check_open_document(&format!("{}::$DATA", exe.to_string_lossy())).is_err());
        assert!(check_open_document(&format!("{} ", exe.to_string_lossy())).map_or(true, |p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))));
    }

    #[test]
    fn open_document_accepts_a_real_pdf_with_double_extension_only_when_the_last_is_pdf() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("informe.exe.pdf");
        fs::write(&f, b"%PDF-").unwrap();
        assert!(check_open_document(&f.to_string_lossy()).is_ok());
    }

    #[test]
    fn open_document_does_not_follow_a_link_to_a_non_pdf() {
        // Un acceso simbólico con nombre .pdf que apunta a un .exe se canoniza al destino y se rechaza (si el sistema deja crearlo).
        let t = tempfile::tempdir().unwrap();
        let target = t.path().join("destino.exe");
        fs::write(&target, b"x").unwrap();
        let link = t.path().join("enlace.pdf");
        if std::os::windows::fs::symlink_file(&target, &link).is_ok() {
            assert_eq!(es(check_open_document(&link.to_string_lossy()).unwrap_err()), "Solo se pueden abrir PDF locales");
        }
    }

    #[test]
    fn open_commands_validate_before_touching_the_plugin() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a b.pdf");
        fs::write(&f, b"x").unwrap();
        assert!(check_open_document(&f.to_string_lossy()).unwrap().ends_with("a b.pdf"));
        assert!(check_reveal_path(&f.to_string_lossy()).is_ok());
        assert!(check_open_path(&t.path().to_string_lossy()).is_ok());
        assert!(check_open_path(&f.to_string_lossy()).is_err());
        assert!(check_reveal_path(&t.path().to_string_lossy()).is_err());
        assert_eq!(es(check_open_path(&t.path().join("no-hay").to_string_lossy()).unwrap_err()), "La carpeta ya no existe");
        assert_eq!(es(check_reveal_path(&t.path().join("no-hay.pdf").to_string_lossy()).unwrap_err()), "El archivo ya no existe");
    }

    /// Una *junction* a una carpeta local: sin privilegios especiales. `None` si el sistema no la deja crear.
    fn junction(link: &Path, target: &Path) -> Option<()> {
        std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output().ok().filter(|o| o.status.success()).map(|_| ())
    }

    #[test]
    fn a_destination_behind_a_local_junction_is_accepted() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        fs::create_dir(&real).unwrap();
        let link = t.path().join("atajo");
        if junction(&link, &real).is_some() {
            assert!(check_dest(&link).is_ok());
            assert!(check_dest(&link.join("sub")).is_ok(), "también si cuelga de un enlace");
        }
    }

    #[test]
    fn export_goes_through_a_local_junction_to_the_real_folder() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        fs::create_dir(&real).unwrap();
        let link = t.path().join("atajo");
        if junction(&link, &real).is_some() {
            let target = export_target(&link.join("reporte.csv")).unwrap();
            assert!(!target.to_string_lossy().contains("atajo"), "{}", target.display());
            assert_eq!(target.file_name().unwrap(), "reporte.csv");
        }
        assert!(export_target(Path::new("reporte.csv")).is_err(), "sin carpeta no se escribe");
    }

    #[test]
    fn export_never_writes_through_an_existing_file_link() {
        let t = tempfile::tempdir().unwrap();
        let victim = t.path().join("victima.txt");
        fs::write(&victim, b"intacto").unwrap();
        let link = t.path().join("reporte.csv");
        if std::os::windows::fs::symlink_file(&victim, &link).is_ok() {
            assert!(export_target(&link).is_err());
            assert_eq!(fs::read(&victim).unwrap(), b"intacto");
        }
    }

    #[test]
    fn a_document_that_is_a_link_to_a_local_pdf_is_accepted() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("a.pdf");
        fs::write(&real, b"%PDF-").unwrap();
        let link = t.path().join("enlace.pdf");
        if std::os::windows::fs::symlink_file(&real, &link).is_ok() {
            assert!(pathsafe::resolve_local(&link).is_ok());
        }
    }

    fn encrypt_spec(user: Option<&str>) -> crate::engine::EncryptSpec {
        crate::engine::EncryptSpec { user: user.map(Into::into), owner: None, print: true, copy: true, modify: false, annotate: true, assemble: false }
    }

    #[test]
    fn check_request_validates_the_encryption_without_quoting_the_password() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.post.encrypt = Some(encrypt_spec(Some("clave-e2e")));
        assert_eq!(check_request(&r), Ok(()));
        r.post.encrypt = Some(encrypt_spec(None));
        let v: serde_json::Value = serde_json::from_str(&check_request(&r).unwrap_err()).unwrap();
        assert_eq!(v["code"], "engine.encrypt.needOne");
        r.post.encrypt = Some(encrypt_spec(Some("mala\nclave-e2e")));
        let err = check_request(&r).unwrap_err();
        assert!(err.contains("engine.encrypt.badChar") && !err.contains("clave-e2e"), "{err}");
    }

    #[test]
    fn no_event_report_or_log_of_a_merge_ever_carries_the_password() {
        let t = tempfile::tempdir().unwrap();
        let mut r = valid_request(t.path());
        r.post.encrypt = Some(encrypt_spec(Some("clave-e2e")));
        r.post.verify = crate::engine::VerifyLevel::Standard;
        let mut seen = String::new();
        let res = merge::run_merge(&r, &engine::FakeMerger, &std::sync::atomic::AtomicBool::new(false), &mut |p| seen.push_str(&serde_json::to_string(&p).unwrap()));
        seen.push_str(&serde_json::to_string(&res).unwrap());
        seen.push_str(&format!("{r:?} {res:?}"));
        for (name, rows) in [("reporte", report::report_rows_l(i18n::Locale::Es, &res, &[])), ("resumen", report::summary_rows_l(i18n::Locale::Es, &r, &res, std::time::Duration::from_secs(1), &chrono::Local::now()))] {
            seen.push_str(&format!("{name} {rows:?}"));
        }
        assert!(res.iter().any(|l| l.encrypted), "el lote salió cifrado: {res:?}");
        assert!(!seen.contains("clave-e2e"), "la clave se filtró");
        assert!(!serde_json::to_string(&r).unwrap().contains("clave-e2e"), "la petición no se serializa de vuelta con la clave");
    }
}

#[cfg(test)]
#[path = "lib_retry_tests.rs"]
mod retry_tests;

#[cfg(test)]
#[path = "storefile_tests.rs"]
mod storefile_tests;

#[cfg(test)]
#[path = "plan_overflow_tests.rs"]
mod plan_overflow_tests;

#[cfg(test)]
#[path = "plan_timing_tests.rs"]
mod plan_timing_tests;
