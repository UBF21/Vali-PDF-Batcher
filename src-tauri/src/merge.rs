use crate::engine::{EngineError, MergeInput, PdfMerger};
use crate::i18n::{Locale, Msg};
use crate::naming::{self, NameVars};
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Layout {
    Flat,
    Subfolder,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Conflict {
    Rename,
    Skip,
    Overwrite,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotJob {
    pub n: u32,
    pub inputs: Vec<MergeInput>,
    pub first: String,
    pub last: String,
    /// Nombre de la carpeta que contiene el primer documento (`{carpeta}`).
    #[serde(default)]
    pub folder: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    pub lots: Vec<LotJob>,
    pub dest: PathBuf,
    pub template: String,
    pub layout: Layout,
    pub conflict: Conflict,
    /// Qué hacer con los originales de los lotes sellados (spec §5.5). Por defecto, dejarlos.
    #[serde(default)]
    pub originals: OriginalsMode,
    /// Carpeta de «procesados»; vacía = `Procesados` dentro del destino (spec D4).
    #[serde(default)]
    pub originals_dir: String,
    /// Añadir un marcador por documento de origen en cada lote (spec §5.7).
    #[serde(default)]
    pub bookmarks: bool,
    /// Reportes automáticos, metadatos, reglas aplicadas, idioma y re-corte por peso (`extras.rules.recut_by_weight`).
    #[serde(default)]
    pub extras: crate::report::Extras,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Qué está pasando de verdad: `analyze` (verificar los documentos al empezar), `group` (fijar el plan), `merge` (un lote
    /// empieza), `index` (hoja índice del lote), `recut` (un lote pesó más que el límite y se vuelve a cortar), `seal` (un lote
    /// terminó: sellado, omitido o fallido) y, ya sin lotes en curso, `save` (huellas), `originals` y `reports`.
    pub phase: String,
    /// Lote en curso (o el último tratado en las fases finales); 0 mientras no hay ninguno.
    pub lot: u32,
    /// Lotes del plan más las partes extra que han salido de re-cortes por peso.
    pub lots_total: u32,
    pub pdfs_done: u32,
    pub pages_done: u32,
    pub lots_sealed: u32,
    pub pct: f64,
    /// Qué pasó con cada lote ya tratado, en orden. Es el dato real: la interfaz no tiene que deducirlo del orden.
    #[serde(default)]
    pub outcomes: Vec<LotMark>,
    /// Partes extra creadas hasta ahora por re-cortes por peso (ya incluidas en `lots_total`).
    #[serde(default)]
    pub extra_lots: u32,
}

fn one() -> u32 {
    1
}

/// El desenlace de un lote (o de una parte de un lote re-cortado) ya tratado dentro del progreso en vivo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotMark {
    pub n: u32,
    pub status: LotStatus,
    /// 1 = el lote del plan; 2.. = partes extra de un re-corte por peso (letras `b`, `c`…).
    #[serde(default = "one")]
    pub part: u32,
}

/// Contadores de una corrida; de aquí salen todos los eventos de progreso.
struct Tally {
    total: u32,
    all_pages: u32,
    pdfs_done: u32,
    pages_done: u32,
    sealed: u32,
    extra: u32,
    outcomes: Vec<LotMark>,
}

impl Tally {
    fn progress(&self, phase: &str, lot: u32) -> Progress {
        Progress {
            phase: phase.into(),
            lot,
            lots_total: self.total + self.extra,
            pdfs_done: self.pdfs_done,
            pages_done: self.pages_done,
            lots_sealed: self.sealed,
            pct: if self.all_pages == 0 { 1.0 } else { f64::from(self.pages_done) / f64::from(self.all_pages) },
            outcomes: self.outcomes.clone(),
            extra_lots: self.extra,
        }
    }
}

/// Progreso de las fases finales (huellas, originales, reportes) a partir de los resultados ya reunidos.
pub fn progress_after(req: &MergeRequest, results: &[LotResult], phase: &str) -> Progress {
    let mut tally = Tally {
        total: req.lots.len() as u32,
        all_pages: req.lots.iter().flat_map(|l| l.inputs.iter()).map(|i| i.pages).sum(),
        pdfs_done: 0,
        pages_done: 0,
        sealed: 0,
        extra: results.iter().filter(|r| r.part > 1).count() as u32,
        outcomes: Vec::new(),
    };
    let mut counted: HashSet<u32> = HashSet::new();
    for r in results {
        // Un lote re-cortado tiene varios resultados con el mismo `n`: sus documentos cuentan una sola vez.
        if counted.insert(r.n) {
            if let Some(job) = req.lots.iter().find(|l| l.n == r.n) {
                tally.pdfs_done += job.inputs.len() as u32;
                tally.pages_done += job.inputs.iter().map(|i| i.pages).sum::<u32>();
            }
        }
        tally.sealed += u32::from(r.status == LotStatus::Sealed);
        tally.outcomes.push(LotMark { n: r.n, status: r.status, part: r.part });
    }
    tally.progress(phase, results.last().map_or(0, |r| r.n))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LotStatus {
    Sealed,
    Skipped,
    Failed,
}

/// Un lote que superó el límite de peso y se dividió (spec re-corte §4.1). Solo bytes y contadores: nunca contraseñas.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecutInfo {
    /// Peso real del primer intento del lote original (el que superó el límite).
    pub first_bytes: u64,
    pub limit_bytes: u64,
    /// Uniones extra que hizo falta hacer para este lote (1 o 2 por parte).
    pub attempts: u32,
    /// Esta parte es la inicial (true) o una continuación (false).
    pub head: bool,
    /// Cuántas partes salieron del lote original.
    pub parts: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotResult {
    pub n: u32,
    /// 1 = el lote del plan; 2.. = continuaciones de un re-corte por peso (el nombre lleva `b`, `c`…).
    #[serde(default = "one")]
    pub part: u32,
    pub file: Option<String>,
    pub pages: u32,
    pub bytes: u64,
    pub status: LotStatus,
    pub error: Option<String>,
    /// Ruta completa del PDF sellado (para verificarlo antes de tocar sus originales).
    #[serde(default)]
    pub output: Option<String>,
    /// Aviso de un lote sellado que quedó incompleto en algo accesorio (p. ej. sin marcadores).
    #[serde(default)]
    pub warning: Option<String>,
    /// Mismo `error` con código y parámetros: la interfaz lo traduce al idioma ACTUAL; `error` queda en el de la petición.
    #[serde(default)]
    pub error_msg: Option<Msg>,
    /// Los avisos con código y parámetros (`warning` es su texto unido por « · »).
    #[serde(default)]
    pub warning_msgs: Vec<Msg>,
    /// El lote tiene un único documento que excede el límite (spec §5.10): se anota en el reporte.
    #[serde(default)]
    pub exceeds: bool,
    /// Páginas de la hoja índice antepuesta al lote (0 = sin hoja índice). `pages` ya las cuenta.
    #[serde(default)]
    pub index_pages: u32,
    /// `Some` si este lote es una parte de un lote re-cortado por peso real.
    #[serde(default)]
    pub recut: Option<RecutInfo>,
    /// Documentos de origen con su posición dentro del lote y lo que pasó con su original.
    #[serde(default)]
    pub docs: Vec<LotDoc>,
}

/// Un documento de origen dentro de un lote (spec §8.2).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotDoc {
    pub name: String,
    pub path: String,
    pub pages: u32,
    /// Primera y última página que ocupa en el lote (desde 1).
    pub start_page: u32,
    pub end_page: u32,
    pub size: Option<u64>,
    /// Huella SHA-256 (hex) del contenido; solo si «Verificar duplicados» está activo.
    #[serde(default)]
    pub sha256: Option<String>,
    /// Qué se hizo con el original; `None` si no se actuó sobre él (dejar, lote no sellado…).
    #[serde(default)]
    pub original: Option<OriginalOutcome>,
}

/// Resultado de copiar o mover un original: el destino si se hizo, el error si no.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalOutcome {
    pub target: Option<String>,
    /// El motivo ya redactado en el idioma de la petición (reportes, historial antiguo).
    pub error: Option<String>,
    /// El mismo motivo con código, para que la interfaz lo traduzca al idioma ACTUAL.
    #[serde(default)]
    pub error_msg: Option<Msg>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OriginalsMode {
    #[default]
    Keep,
    Copy,
    Move,
}

pub fn unique_path(p: &Path) -> PathBuf {
    if !p.exists() {
        return p.to_path_buf();
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let dir = p.parent().unwrap_or_else(|| Path::new(""));
    (2..)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|c| !c.exists())
        .expect("rango infinito")
}

/// Mensaje (con código) si el archivo ya no está o su tamaño o fecha difieren de los que vio el análisis (spec §13).
/// Sin tamaño ni fecha esperados no se comprueba nada.
pub(crate) fn changed_msg(input: &MergeInput) -> Option<Msg> {
    if input.size.is_none() && input.modified.is_none() {
        return None;
    }
    let name = input.path.file_name().map_or_else(|| input.path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let Ok(meta) = fs::metadata(&input.path) else {
        return Some(Msg::new("engine.changed.gone").with("name", name));
    };
    // OneDrive pudo liberar el espacio del archivo después del análisis: leerlo lo descargaría, así que se excluye con aviso.
    if crate::cloud::is_cloud_only(&input.path) {
        return Some(Msg::new("engine.changed.cloud").with("name", name));
    }
    if input.size.is_some_and(|s| s != meta.len()) {
        return Some(Msg::new("engine.changed.size").with("name", name));
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    if input.modified.is_some_and(|m| m != modified) {
        return Some(Msg::new("engine.changed.modified").with("name", name));
    }
    None
}

/// Mismo aviso en español como texto (lo usan el análisis y los originales).
pub(crate) fn changed_since_analysis(input: &MergeInput) -> Option<String> {
    changed_msg(input).map(|m| m.render(Locale::Es))
}

/// Los documentos del lote con las páginas que ocupan dentro de él.
fn lot_docs(job: &LotJob) -> Vec<LotDoc> {
    let mut next = 1u32;
    job.inputs
        .iter()
        .map(|i| {
            let start = next;
            next += i.pages;
            LotDoc {
                name: i.path.file_name().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned()),
                path: i.path.to_string_lossy().into_owned(),
                pages: i.pages,
                start_page: start,
                end_page: next.saturating_sub(1).max(start),
                size: i.size.or_else(|| fs::metadata(&i.path).ok().map(|m| m.len())),
                sha256: None,
                original: None,
            }
        })
        .collect()
}

/// La hoja índice del lote: cada documento con su página de inicio, contando la propia hoja (que ocupa las primeras).
fn index_sheet(job: &LotJob, lot_name: &str, locale: Locale) -> crate::indexsheet::IndexSheet {
    let offset = crate::indexsheet::page_count(job.inputs.len());
    let mut page = 1 + offset;
    let entries = job
        .inputs
        .iter()
        .map(|i| {
            let name = i.path.file_stem().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
            let entry = (name, page);
            page += i.pages;
            entry
        })
        .collect();
    crate::indexsheet::IndexSheet { title: lot_name.to_owned(), entries, locale }
}

/// Mueve los marcadores de un documento a su sitio dentro del lote: `offset` es la página anterior a la suya.
/// Un destino fuera de las páginas del documento se queda sin destino (solo título) en vez de apuntar a otro.
fn shift_outline(marks: &[crate::engine::Bookmark], offset: u32, pages: u32) -> Vec<crate::engine::Bookmark> {
    marks
        .iter()
        .map(|m| crate::engine::Bookmark {
            title: m.title.clone(),
            page: if m.page >= 1 && m.page <= pages { m.page + offset } else { 0 },
            kids: shift_outline(&m.kids, offset, pages),
            open: m.open,
            view: m.view.clone(),
        })
        .collect()
}

/// Un marcador por documento (su nombre sin extensión, en su primera página dentro del lote, tras las `offset` de la hoja índice) con, anidados bajo él,
/// los marcadores que el documento ya traía (spec §8.3). Devuelve también los avisos de los documentos cuyos marcadores
/// no se pudieron leer: ese documento queda sin anidados, pero su marcador y los demás se escriben igualmente.
fn lot_bookmarks(job: &LotJob, merger: &dyn PdfMerger, offset: u32) -> (Vec<crate::engine::Bookmark>, Vec<Msg>) {
    let mut page = 1 + offset;
    let mut warnings = Vec::new();
    let marks = job
        .inputs
        .iter()
        .map(|i| {
            let title = i.path.file_stem().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
            let mut mark = crate::engine::Bookmark::at(title, page);
            match merger.source_outline(i) {
                Ok(own) => {
                    mark.kids = shift_outline(&own, page - 1, i.pages);
                    mark.open = !mark.kids.is_empty();
                }
                Err(e) => {
                    let name = i.path.file_name().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
                    warnings.push(Msg::new("engine.merge.sourceOutline").with("name", name).with("detail", e));
                }
            }
            page += i.pages;
            mark
        })
        .collect();
    (marks, warnings)
}

fn size_label(bytes: u64) -> String {
    format!("{:.1}MB", bytes as f64 / (1024.0 * 1024.0)).replace('.', ",")
}

/// Limpia el `.part` (y la carpeta recién creada, si quedó vacía) cuando el lote se abandona sin
/// llegar a decidir su resultado: pánico del motor, cancelación a mitad de lote o un intento que se descarta
/// porque pesó más que el límite y el lote se va a re-cortar.
struct PartGuard {
    part: PathBuf,
    folder: Option<PathBuf>,
    armed: bool,
}

impl Drop for PartGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.part);
            if let Some(f) = &self.folder {
                let _ = fs::remove_dir(f);
            }
        }
    }
}

/// Reintentos máximos por lote (spec re-corte §1: «máximo 2 reintentos por lote», 3 uniones como mucho).
const MAX_RETRIES: u32 = 2;

/// Lo que pasa durante el sellado de un lote y la corrida necesita saber para informar.
enum Ev<'a> {
    /// Cambio de fase (`index`…).
    Phase(&'a str),
    /// Se descartó un intento por pesar de más: sale una parte extra y se vuelve a unir.
    Cut,
    /// Una parte (o el lote entero) quedó resuelta: sellada, omitida o fallida.
    Part(Box<LotResult>),
}

/// Estado compartido de la corrida mientras se sellan lotes.
struct Run<'a> {
    req: &'a MergeRequest,
    merger: &'a dyn PdfMerger,
    now: &'a chrono::DateTime<chrono::Local>,
    cancel: &'a AtomicBool,
    locale: Locale,
    /// Lotes del plan: `{total}` en los nombres (los ya sellados no pueden cambiar).
    total: u32,
    sealed_now: HashSet<PathBuf>,
    /// Uniones de re-corte que aún se permiten en toda la corrida (evita bucles de coste en discos lentos).
    recut_left: u32,
}

/// Un intento unido a `.part` que todavía no se selló: se mide, y se sella o se descarta.
struct Staged {
    base: LotResult,
    target: PathBuf,
    guard: PartGuard,
    warnings: Vec<Msg>,
    index_pages: u32,
    /// Peso real del `.part`, ya con hoja índice, marcadores y metadatos; 0 si no hay límite de peso (no se mide).
    written_bytes: u64,
}

enum Attempt {
    /// Cancelado a mitad: no queda nada y el lote no se informa.
    Cancelled,
    /// Resuelto sin llegar a unir (omitido) o fallido.
    Done(Box<LotResult>),
    Staged(Box<Staged>),
}

fn warnings_text(w: &[Msg], l: Locale) -> Option<String> {
    (!w.is_empty()).then(|| w.iter().map(|m| m.render(l)).collect::<Vec<_>>().join(" · "))
}

impl Staged {
    /// Renombra el `.part` al nombre definitivo. Un fallo al renombrar deja el lote como fallido y limpia.
    fn seal(self, run: &mut Run, extra: Vec<Msg>) -> LotResult {
        let Staged { mut base, target, mut guard, mut warnings, index_pages, .. } = self;
        warnings.extend(extra);
        if let Err(e) = fs::rename(&guard.part, &target) {
            let msg = Msg::raw(e.to_string());
            base.status = LotStatus::Failed;
            base.error = Some(msg.render(run.locale));
            base.error_msg = Some(msg);
            return base; // el guardián, aún armado, retira el `.part` y la carpeta creada
        }
        guard.armed = false;
        base.file = target.file_name().map(|f| f.to_string_lossy().into_owned());
        base.bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
        base.output = Some(target.to_string_lossy().into_owned());
        run.sealed_now.insert(target);
        base.warning = warnings_text(&warnings, run.locale);
        base.warning_msgs = warnings;
        // Con hoja índice, las páginas del PDF real y el rango de cada documento cuentan con ella.
        base.pages += index_pages;
        base.index_pages = index_pages;
        for d in &mut base.docs {
            d.start_page += index_pages;
            d.end_page += index_pages;
        }
        base
    }
}

/// Une el lote (o una parte de él) a un `.part` con todos sus extras, sin sellarlo. Decide el conflicto de nombre,
/// crea la carpeta y mide el peso real si hay límite de peso.
fn attempt(job: &LotJob, part: u32, notes: &[Msg], run: &mut Run, step: &mut dyn FnMut(Ev)) -> Attempt {
    let (req, merger, now, locale) = (run.req, run.merger, run.now, run.locale);
    let pages: u32 = job.inputs.iter().map(|i| i.pages).sum();
    let est: u64 = job.inputs.iter().filter_map(|i| fs::metadata(&i.path).ok()).map(|m| m.len()).sum();
    let vars = NameVars {
        n: job.n,
        n_suffix: naming::part_suffix(part),
        total: run.total,
        pages,
        size: size_label(est),
        date: now.format("%Y-%m-%d").to_string(),
        time: now.format("%H-%M").to_string(),
        first: job.first.clone(),
        last: job.last.clone(),
        folder: job.folder.clone(),
    };
    let docs = lot_docs(job);
    let result = |status: LotStatus, error: Option<Msg>| LotResult {
        n: job.n,
        part,
        file: None,
        pages,
        bytes: 0,
        status,
        error: error.as_ref().map(|m| m.render(locale)),
        output: None,
        warning: None,
        error_msg: error,
        warning_msgs: Vec::new(),
        exceeds: req.extras.exceeds.contains(&job.n),
        index_pages: 0,
        recut: None,
        docs: docs.clone(),
    };
    let fail = |msg: Msg| Attempt::Done(Box::new(result(LotStatus::Failed, Some(msg))));
    // Si un original cambió desde el análisis, el lote no se une: el recuento y el nombre serían falsos.
    if let Some(msg) = job.inputs.iter().find_map(changed_msg) {
        return fail(msg);
    }
    let base = match naming::render(&req.template, &vars) {
        Ok(b) => b,
        Err(e) => return fail(Msg::from_err(e)),
    };
    let folder = match req.layout {
        Layout::Flat => req.dest.clone(),
        Layout::Subfolder => req.dest.join(&base),
    };
    let mut target = folder.join(format!("{base}.pdf"));
    if run.sealed_now.contains(&target) {
        // Lo escribió esta misma corrida (p. ej. plantilla sin {n}): nunca se omite ni se pisa.
        target = unique_path(&target);
    } else if target.exists() {
        match req.conflict {
            Conflict::Rename => target = unique_path(&target),
            Conflict::Skip => return Attempt::Done(Box::new(result(LotStatus::Skipped, None))),
            Conflict::Overwrite => {}
        }
    }
    // La carpeta se crea ya decidido el conflicto, y si el lote falla y la creamos nosotros se retira.
    let created_folder = !folder.exists();
    if let Err(e) = fs::create_dir_all(&folder) {
        return fail(Msg::raw(e.to_string()));
    }
    let part_path = PathBuf::from(format!("{}.part", target.display()));
    // Si el motor entra en pánico, o este intento se abandona, el guardián retira el `.part` y la carpeta que creamos.
    let guard = PartGuard { part: part_path.clone(), folder: created_folder.then(|| folder.clone()), armed: true };
    let written = merger.merge_cancellable(&job.inputs, &part_path, run.cancel);
    let mut warnings: Vec<Msg> = notes.to_vec();
    let mut index_pages = 0u32;
    // `w` son las páginas realmente escritas (qpdf las cuenta del archivo generado).
    match written {
        Ok(w) if w == pages => {
            // Hoja índice (spec §5.7): va primero, porque anteponerla reconstruye el PDF y descartaría los marcadores. Si
            // no se puede generar, el lote se sella sin ella y nada se desplaza.
            if req.extras.index_sheet {
                step(Ev::Phase("index"));
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let sheet = index_sheet(job, &lot_name, locale);
                match merger.add_index(&part_path, &sheet) {
                    Ok(added) => index_pages = added,
                    Err(e) => warnings.push(Msg::new("engine.merge.noIndex").with("detail", e.msg().render(locale))),
                }
            }
            // Marcadores (spec §5.7): si no se pueden escribir, el lote se sella igualmente y se avisa.
            if req.bookmarks {
                let (marks, notes) = lot_bookmarks(job, merger, index_pages);
                match merger.add_bookmarks(&part_path, &marks) {
                    Ok(()) => warnings.extend(notes),
                    Err(e) => warnings.push(Msg::new("engine.merge.noBookmarks").with("detail", e.msg().render(locale))),
                }
            }
            // Metadatos propios (spec §5.7), con el nombre definitivo del lote; si fallan, el lote se sella sin ellos.
            if req.extras.metadata {
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let entries = [("ValiLote".to_owned(), lot_name), ("ValiFecha".to_owned(), now.format("%Y-%m-%d").to_string())];
                if let Err(e) = merger.set_metadata(&part_path, &entries) {
                    warnings.push(Msg::new("engine.merge.noMetadata").with("detail", e.msg().render(locale)));
                }
            }
            // Peso real del archivo final (solo con límite de peso: sin él no hay ninguna lectura de más).
            let written_bytes = if req.extras.rules.max_bytes.is_some() { fs::metadata(&part_path).map_or(0, |m| m.len()) } else { 0 };
            Attempt::Staged(Box::new(Staged { base: result(LotStatus::Sealed, None), target, guard, warnings, index_pages, written_bytes }))
        }
        Ok(w) => fail(Msg::new("engine.merge.pageMismatch").with("expected", pages).with("written", w)),
        // Cancelado a mitad de lote: no es un fallo ni se informa; no queda nada a medias (el guardián limpia).
        Err(EngineError::Cancelled) => Attempt::Cancelled,
        Err(e) => fail(e.msg()),
    }
}

/// Dónde cortar un lote que pesó `real` bytes y debía pesar como mucho `limit`: cuántos documentos se quedan al
/// inicio (`1 ≤ keep < len`); el resto sale como lote nuevo. Determinista y sin E/S.
///
/// El cálculo usa la proporción real entre lo que pesó la unión y lo que sumaban los originales (marcadores, índice,
/// reescritura), con el margen de la holgura (mínimo 2 %); el 2.º reintento es un 3 % más conservador. Cuando el exceso
/// es pequeño sale justo el último documento; cuando es grande salen varios de una vez (menos uniones, que es lo caro).
pub fn choose_cut(sizes: &[u64], real: u64, limit: u64, slack_percent: u32, attempt_no: u32) -> usize {
    let len = sizes.len();
    if len <= 1 {
        return len;
    }
    let est: u64 = sizes.iter().sum();
    let ratio = if est == 0 { 1.0 } else { (real as f64 / est as f64).max(1.0) };
    let guard = if slack_percent > 0 { f64::from(slack_percent) / 100.0 } else { 0.02 };
    let target = limit as f64 * (1.0 - guard) * if attempt_no >= 2 { 0.97 } else { 1.0 };
    let (mut keep, mut acc) = (0usize, 0f64);
    for s in &sizes[..len - 1] {
        if (acc + *s as f64) * ratio > target {
            break;
        }
        acc += *s as f64;
        keep += 1;
    }
    keep.max(1)
}

/// Pesos relativos de los documentos para elegir el corte: su tamaño; si falta alguno, sus páginas (la proporción
/// real/estimado se calcula con el mismo criterio, así que cualquier medida coherente sirve).
fn cut_weights(job: &LotJob) -> Vec<u64> {
    let sizes: Vec<Option<u64>> = job.inputs.iter().map(|i| i.size.or_else(|| fs::metadata(&i.path).ok().map(|m| m.len()))).collect();
    if sizes.iter().all(|s| s.is_some_and(|v| v > 0)) {
        sizes.into_iter().flatten().collect()
    } else {
        job.inputs.iter().map(|i| u64::from(i.pages.max(1))).collect()
    }
}

fn stem_of(i: &MergeInput) -> String {
    i.path.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}

/// Un lote con solo `inputs`, recalculando `first`/`last`.
fn sub_job(job: &LotJob, inputs: Vec<MergeInput>) -> LotJob {
    LotJob {
        n: job.n,
        first: inputs.first().map_or_else(|| job.first.clone(), stem_of),
        last: inputs.last().map_or_else(|| job.last.clone(), stem_of),
        folder: job.folder.clone(),
        inputs,
    }
}

/// Cómo terminó el sellado de un lote del plan.
struct LotOutcome {
    /// false = se canceló a mitad (lo ya sellado se conserva; lo que estaba en curso no se informa).
    complete: bool,
    /// Peso real del primer intento que superó el límite; `None` si el lote nunca se re-cortó.
    first_over: Option<u64>,
    /// Uniones extra hechas (cortes).
    cuts: u32,
}

/// Sella un lote del plan. Los documentos que desaparecieron o cambiaron desde el análisis se excluyen con un aviso (spec §13):
/// el resto del lote se une con sus páginas reales. Si no queda ninguno, el lote falla con el motivo del primero.
/// Con límite de peso, un lote cuyo PDF unido pesa más se divide y se vuelve a unir (hasta 2 reintentos por parte).
fn seal_lot(job: &LotJob, run: &mut Run, step: &mut dyn FnMut(Ev)) -> LotOutcome {
    let changed: Vec<Msg> = job.inputs.iter().filter_map(changed_msg).collect();
    let (first_job, mut notes) = if changed.is_empty() || changed.len() == job.inputs.len() {
        (job.clone(), Vec::new())
    } else {
        let kept: Vec<MergeInput> = job.inputs.iter().filter(|i| changed_msg(i).is_none()).cloned().collect();
        let notes = changed
            .into_iter()
            .map(|m| Msg { code: m.code.replace("engine.changed.", "engine.excluded."), params: m.params })
            .collect();
        (sub_job(job, kept), notes)
    };
    let limit = run.req.extras.rules.max_bytes;
    let slack = run.req.extras.rules.slack_percent;
    let recut_on = run.req.extras.rules.recut_by_weight;
    let mut queue: VecDeque<LotJob> = VecDeque::from([first_job]);
    let mut out = LotOutcome { complete: true, first_over: None, cuts: 0 };
    let mut part_no = 0u32;
    while let Some(mut cur) = queue.pop_front() {
        part_no += 1;
        let (mut budget, mut tries) = (MAX_RETRIES, 0u32);
        loop {
            if run.cancel.load(Ordering::SeqCst) && tries > 0 {
                out.complete = false;
                return out;
            }
            match attempt(&cur, part_no, &notes, run, step) {
                Attempt::Cancelled => {
                    out.complete = false;
                    return out;
                }
                Attempt::Done(r) => {
                    step(Ev::Part(r));
                    break;
                }
                Attempt::Staged(staged) => {
                    let over = limit.filter(|w| staged.written_bytes > *w);
                    let Some(max) = over else {
                        let r = staged.seal(run, Vec::new());
                        step(Ev::Part(Box::new(r)));
                        break;
                    };
                    let real = staged.written_bytes;
                    let n_docs = cur.inputs.len();
                    let warn = |code: &str| Msg::new(code).with("real", real).with("max", max).with("attempts", tries);
                    if n_docs == 1 {
                        // Un documento no se parte: se sella con aviso (si el plan ya lo marcó «excede», no se duplica).
                        let extra = if run.req.extras.exceeds.contains(&cur.n) { Vec::new() } else { vec![warn("engine.recut.singleDoc")] };
                        let r = staged.seal(run, extra);
                        step(Ev::Part(Box::new(r)));
                        break;
                    }
                    if !recut_on {
                        let r = staged.seal(run, vec![warn("engine.recut.off")]);
                        step(Ev::Part(Box::new(r)));
                        break;
                    }
                    if budget == 0 {
                        let r = staged.seal(run, vec![warn("engine.recut.stillOver")]);
                        step(Ev::Part(Box::new(r)));
                        break;
                    }
                    if run.recut_left == 0 {
                        let r = staged.seal(run, vec![warn("engine.recut.capped")]);
                        step(Ev::Part(Box::new(r)));
                        break;
                    }
                    // Re-cortar: se descarta este intento (el guardián borra el `.part` y la carpeta), la cola sale como
                    // lote nuevo y se vuelve a unir la cabeza recortada.
                    out.first_over.get_or_insert(real);
                    let keep = choose_cut(&cut_weights(&cur), real, max, slack, tries + 1).clamp(1, n_docs - 1);
                    drop(staged);
                    let tail = sub_job(&cur, cur.inputs[keep..].to_vec());
                    cur = sub_job(&cur, cur.inputs[..keep].to_vec());
                    queue.push_front(tail);
                    run.recut_left -= 1;
                    budget -= 1;
                    tries += 1;
                    out.cuts += 1;
                    step(Ev::Cut);
                }
            }
        }
        // Los avisos de documentos excluidos pertenecen al lote, no a cada parte: van en la primera.
        notes.clear();
    }
    out
}

pub fn run_merge(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    on: &mut dyn FnMut(Progress),
) -> Vec<LotResult> {
    let mut results = Vec::new();
    run_merge_into(req, merger, cancel, &AtomicBool::new(false), on, chrono::Local::now(), &mut results);
    results
}

/// Como `run_merge`, con el reloj inyectado: `{fecha}` y `{hora}` valen lo mismo en todos los lotes.
pub fn run_merge_at(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
) -> Vec<LotResult> {
    let mut results = Vec::new();
    run_merge_into(req, merger, cancel, &AtomicBool::new(false), on, now, &mut results);
    results
}

/// Anota en las partes de un lote re-cortado cuántas son y cuánto pesó el primer intento.
fn mark_recut(parts: &mut [LotResult], outcome: &LotOutcome, limit: Option<u64>) {
    let (Some(first), Some(limit)) = (outcome.first_over, limit) else { return };
    let total = parts.len() as u32;
    for (i, r) in parts.iter_mut().enumerate() {
        r.recut = Some(RecutInfo { first_bytes: first, limit_bytes: limit, attempts: outcome.cuts, head: i == 0, parts: total });
    }
}

/// Deja cada resultado en `results` según se produce: si el motor entra en pánico, quien llama
/// conserva los lotes que ya estaban sellados en disco. Devuelve `true` si se trataron todos los lotes del plan
/// (`false` si una cancelación cortó la corrida).
pub fn run_merge_into(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
    results: &mut Vec<LotResult>,
) -> bool {
    let mut tally = Tally {
        total: req.lots.len() as u32,
        all_pages: req.lots.iter().flat_map(|l| l.inputs.iter()).map(|i| i.pages).sum(),
        pdfs_done: 0,
        pages_done: 0,
        sealed: 0,
        extra: 0,
        outcomes: Vec::new(),
    };
    let mut run = Run {
        req,
        merger,
        now: &now,
        cancel,
        locale: Locale::parse(&req.extras.locale),
        total: tally.total,
        // Archivos sellados por esta corrida: un lote posterior no los trata como «ya existentes».
        sealed_now: HashSet::new(),
        recut_left: 2 * tally.total,
    };

    // Analizar: se comprueba de nuevo cada documento contra lo que se analizó (el plan puede llevar minutos esperando).
    // `pdfs_done` cuenta aquí los documentos verificados; no son documentos unidos.
    on(tally.progress("analyze", 0));
    let checked = req.lots.iter().flat_map(|l| l.inputs.iter()).count() as u32;
    for (k, input) in req.lots.iter().flat_map(|l| l.inputs.iter()).enumerate() {
        let _ = changed_msg(input);
        let mut p = tally.progress("analyze", 0);
        p.pdfs_done = k as u32 + 1;
        if p.pdfs_done == checked || p.pdfs_done.is_multiple_of(16) {
            on(p);
        }
    }
    // Agrupar: el plan queda fijado con sus lotes y totales; el reparto en sí se calculó al planificar.
    on(tally.progress("group", 0));

    for job in &req.lots {
        // La pausa se respeta entre lotes; cancelar la interrumpe.
        while pause.load(Ordering::SeqCst) && !cancel.load(Ordering::SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        if cancel.load(Ordering::SeqCst) {
            return false;
        }
        on(tally.progress("merge", job.n));
        let (pdfs_before, pages_before) = (tally.pdfs_done, tally.pages_done);
        let first_of_lot = results.len();
        let outcome = seal_lot(job, &mut run, &mut |ev| match ev {
            Ev::Phase(phase) => on(tally.progress(phase, job.n)),
            Ev::Cut => {
                tally.extra += 1;
                on(tally.progress("recut", job.n));
            }
            Ev::Part(r) => {
                tally.sealed += u32::from(r.status == LotStatus::Sealed);
                tally.pdfs_done += r.docs.len() as u32;
                tally.pages_done += r.docs.iter().map(|d| d.pages).sum::<u32>();
                tally.outcomes.push(LotMark { n: r.n, status: r.status, part: r.part });
                on(tally.progress("seal", job.n));
                results.push(*r);
            }
        });
        mark_recut(&mut results[first_of_lot..], &outcome, req.extras.rules.max_bytes);
        if !outcome.complete {
            return false;
        }
        // El lote del plan cuenta completo (también los documentos excluidos por haber cambiado).
        tally.pdfs_done = pdfs_before + job.inputs.len() as u32;
        tally.pages_done = pages_before + job.inputs.iter().map(|i| i.pages).sum::<u32>();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::FakeMerger;
    use tempfile::tempdir;

    fn job(n: u32, pages: &[u32]) -> LotJob {
        LotJob {
            n,
            inputs: pages
                .iter()
                .enumerate()
                .map(|(i, p)| MergeInput { path: format!("d{n}_{i}.pdf").into(), password: None, pages: *p, size: None, modified: None })
                .collect(),
            first: format!("d{n}_0"),
            last: format!("d{n}_end"),
            folder: String::new(),
        }
    }

    fn req(dest: &Path, lots: Vec<LotJob>, layout: Layout, conflict: Conflict) -> MergeRequest {
        MergeRequest {
            lots,
            dest: dest.to_path_buf(),
            template: "Lote_{n:3}_p{paginas}".into(),
            layout,
            conflict,
            originals: OriginalsMode::Keep,
            originals_dir: String::new(),
            bookmarks: false,
            extras: Default::default(),
        }
    }

    fn run(r: &MergeRequest, m: &dyn PdfMerger, cancel: &AtomicBool) -> (Vec<LotResult>, Vec<Progress>) {
        let mut events = Vec::new();
        let res = run_merge(r, m, cancel, &mut |p| events.push(p));
        (res, events)
    }

    #[test]
    fn seals_each_lot_flat_without_leaving_part_files() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[10, 5]), job(2, &[7])], Layout::Flat, Conflict::Rename);
        let (res, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res.len(), 2);
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed));
        assert!(t.path().join("Lote_001_p15.pdf").exists());
        assert!(t.path().join("Lote_002_p7.pdf").exists());
        assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".part")));
        let last = ev.last().unwrap();
        assert_eq!((last.lots_sealed, last.pdfs_done, last.pages_done), (2, 3, 22));
        assert!((last.pct - 1.0).abs() < 1e-9);
    }

    #[test]
    fn subfolder_layout_puts_each_lot_in_its_folder() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Subfolder, Conflict::Rename);
        run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(t.path().join("Lote_001_p3").join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn rename_conflict_adds_a_suffix() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(t.path().join("Lote_001_p3 (2).pdf").exists());
        assert_eq!(fs::read(t.path().join("Lote_001_p3.pdf")).unwrap(), b"viejo");
        assert_eq!(res[0].file.as_deref(), Some("Lote_001_p3 (2).pdf"));
    }

    #[test]
    fn skip_conflict_leaves_the_existing_file() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Skip);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Skipped);
        assert_eq!(fs::read(t.path().join("Lote_001_p3.pdf")).unwrap(), b"viejo");
    }

    #[test]
    fn overwrite_conflict_replaces_the_file() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Overwrite);
        run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(crate::scan::is_pdf(&t.path().join("Lote_001_p3.pdf")));
    }

    struct Failing;
    impl PdfMerger for Failing {
        fn merge(&self, _i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            fs::write(o, b"basura").unwrap();
            Err(EngineError::Corrupt("roto".into()))
        }
    }

    #[test]
    fn a_failing_lot_is_reported_cleaned_up_and_does_not_stop_the_rest() {
        struct FailFirst(std::sync::atomic::AtomicU32);
        impl PdfMerger for FailFirst {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                    Failing.merge(i, o)
                } else {
                    FakeMerger.merge(i, o)
                }
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FailFirst(Default::default()), &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(res[0].error.as_ref().unwrap().contains("roto"));
        assert_eq!(res[1].status, LotStatus::Sealed);
        assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".part")));
    }

    #[test]
    fn page_count_mismatch_fails_the_lot() {
        struct Short;
        impl PdfMerger for Short {
            fn merge(&self, _i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                fs::write(o, b"%PDF-1.7").unwrap();
                Ok(1)
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &Short, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(!t.path().join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn cancel_keeps_sealed_lots_and_stops() {
        struct CancelAfterFirst<'a>(&'a AtomicBool);
        impl PdfMerger for CancelAfterFirst<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                let r = FakeMerger.merge(i, o);
                self.0.store(true, Ordering::SeqCst);
                r
            }
        }
        let t = tempdir().unwrap();
        let cancel = AtomicBool::new(false);
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &CancelAfterFirst(&cancel), &cancel);
        assert_eq!(res.len(), 1);
        assert!(t.path().join("Lote_001_p3.pdf").exists());
        assert!(!t.path().join("Lote_002_p4.pdf").exists());
    }

    #[test]
    fn all_lots_of_a_run_share_the_same_timestamp() {
        use chrono::TimeZone;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.template = "L{n}_{fecha}_{hora}".into();
        let now = chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap();
        let res = run_merge_at(&r, &FakeMerger, &AtomicBool::new(false), &mut |_| {}, now);
        assert_eq!(res[0].file.as_deref(), Some("L1_2026-12-08_09-05.pdf"));
        assert_eq!(res[1].file.as_deref(), Some("L2_2026-12-08_09-05.pdf"));
    }

    /// Merger que cuenta cuántas veces se invoca.
    struct Counting(std::sync::atomic::AtomicU32);
    impl PdfMerger for Counting {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            FakeMerger.merge(i, o)
        }
    }

    fn mtime(p: &Path) -> i64 {
        fs::metadata(p).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64
    }

    /// Lote de un documento real, con el tamaño y la fecha que vio el análisis.
    fn analyzed_job(dir: &Path, content: &[u8]) -> (LotJob, PathBuf) {
        let p = dir.join("a.pdf");
        fs::write(&p, content).unwrap();
        let input = MergeInput {
            path: p.clone(),
            password: None,
            pages: 3,
            size: Some(fs::metadata(&p).unwrap().len()),
            modified: Some(mtime(&p)),
        };
        (LotJob { n: 1, inputs: vec![input], first: "a".into(), last: "a".into(), folder: String::new() }, p)
    }

    fn run_one(t: &Path, job: LotJob, m: &dyn PdfMerger) -> LotResult {
        let r = req(&t.join("out"), vec![job], Layout::Flat, Conflict::Rename);
        run(&r, m, &AtomicBool::new(false)).0.remove(0)
    }

    #[test]
    fn a_lot_cancelled_mid_run_leaves_nothing_and_is_not_reported() {
        struct CancelsMidLot;
        impl PdfMerger for CancelsMidLot {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.merge_cancellable(i, o, &AtomicBool::new(false))
            }
            fn merge_cancellable(&self, _i: &[MergeInput], o: &Path, _c: &AtomicBool) -> Result<u32, EngineError> {
                fs::write(o, b"a medias").unwrap();
                Err(EngineError::Cancelled)
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Subfolder, Conflict::Rename);
        let (res, _) = run(&r, &CancelsMidLot, &AtomicBool::new(false));
        assert!(res.is_empty(), "un lote cancelado no se informa ni se cuenta como fallo: {res:?}");
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "no debe quedar ni .part ni carpeta");
    }

    #[test]
    fn the_folder_of_the_first_document_names_the_lot() {
        let t = tempdir().unwrap();
        let mut j = job(1, &[3]);
        j.folder = "Clientes".into();
        let mut r = req(t.path(), vec![j], Layout::Flat, Conflict::Rename);
        r.template = "{carpeta}_{n}".into();
        let res = run(&r, &FakeMerger, &AtomicBool::new(false)).0.remove(0);
        assert_eq!(res.file.as_deref(), Some("Clientes_1.pdf"), "{res:?}");
    }

    #[test]
    fn a_request_without_folder_still_deserializes() {
        let j: LotJob = serde_json::from_str(r#"{"n":1,"inputs":[],"first":"a","last":"b"}"#).unwrap();
        assert_eq!(j.folder, "");
    }

    fn run_with_pause(t: &Path, pause: &AtomicBool, cancel: &AtomicBool) -> Vec<LotResult> {
        let r = req(t, vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let mut results = Vec::new();
        run_merge_into(&r, &FakeMerger, cancel, pause, &mut |_| {}, chrono::Local::now(), &mut results);
        results
    }

    #[test]
    fn a_paused_run_waits_between_lots_and_resumes() {
        let t = tempdir().unwrap();
        let (pause, cancel) = (AtomicBool::new(true), AtomicBool::new(false));
        std::thread::scope(|s| {
            let h = s.spawn(|| run_with_pause(t.path(), &pause, &cancel));
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "en pausa no se sella ningún lote");
            pause.store(false, Ordering::SeqCst);
            assert_eq!(h.join().unwrap().len(), 2);
        });
    }

    #[test]
    fn cancelling_while_paused_ends_the_run_without_more_lots() {
        let t = tempdir().unwrap();
        let (pause, cancel) = (AtomicBool::new(true), AtomicBool::new(false));
        std::thread::scope(|s| {
            let h = s.spawn(|| run_with_pause(t.path(), &pause, &cancel));
            std::thread::sleep(std::time::Duration::from_millis(200));
            cancel.store(true, Ordering::SeqCst);
            assert!(h.join().unwrap().is_empty());
        });
    }

    #[test]
    fn an_unchanged_document_merges() {
        let t = tempdir().unwrap();
        let (job, _) = analyzed_job(t.path(), b"%PDF-1.4 original");
        let m = Counting(Default::default());
        assert_eq!(run_one(t.path(), job, &m).status, LotStatus::Sealed);
        assert_eq!(m.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_document_that_changed_size_fails_the_lot_before_merging() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        fs::write(&p, b"%PDF-1.4 otro contenido mas largo").unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf") && e.contains("cambió")), "{r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 0, "no debe llegar a unir");
        assert!(!t.path().join("out").exists() || fs::read_dir(t.path().join("out")).unwrap().count() == 0);
    }

    #[test]
    fn a_document_modified_with_the_same_size_fails_the_lot() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        fs::File::options().write(true).open(&p).unwrap().set_modified(later).unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Failed, "{r:?}");
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
    }

    #[test]
    fn a_document_that_disappeared_fails_the_lot_with_its_name() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        fs::remove_file(&p).unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
    }

    /// Lote de dos documentos reales analizados: `a.pdf` (3 págs.) y `b.pdf` (3 págs.), con su tamaño y fecha.
    fn two_analyzed(dir: &Path) -> (LotJob, PathBuf, PathBuf) {
        let (mut job, a) = analyzed_job(dir, b"%PDF-1.4 uno");
        let b = dir.join("b.pdf");
        fs::write(&b, b"%PDF-1.4 dos").unwrap();
        let mut second = job.inputs[0].clone();
        second.path = b.clone();
        second.size = Some(fs::metadata(&b).unwrap().len());
        second.modified = Some(mtime(&b));
        job.inputs.push(second);
        job.last = "b".into();
        (job, a, b)
    }

    #[test]
    fn a_vanished_document_is_excluded_and_the_rest_of_the_lot_is_sealed_with_a_notice() {
        let t = tempdir().unwrap();
        let (job, _a, b) = two_analyzed(t.path());
        fs::remove_file(&b).unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert_eq!(r.pages, 3, "solo cuenta el documento que sí se unió");
        assert_eq!(r.docs.len(), 1, "el excluido no figura entre los unidos");
        assert!(r.docs[0].path.ends_with("a.pdf"));
        assert!(r.warning.as_deref().is_some_and(|w| w.contains("b.pdf") && w.contains("ya no está")), "{r:?}");
        assert!(r.file.as_deref().is_some_and(|f| f.contains("p3")), "el nombre lleva las páginas reales: {r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_document_that_changed_is_excluded_from_a_multi_document_lot() {
        let t = tempdir().unwrap();
        let (job, a, _b) = two_analyzed(t.path());
        fs::write(&a, b"%PDF-1.4 uno pero mucho mas largo").unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert_eq!(r.docs.len(), 1);
        assert!(r.docs[0].path.ends_with("b.pdf"));
        assert!(r.warning.as_deref().is_some_and(|w| w.contains("a.pdf") && w.contains("cambió")), "{r:?}");
    }

    #[test]
    fn a_lot_whose_documents_all_vanished_fails_naming_the_first() {
        let t = tempdir().unwrap();
        let (job, a, b) = two_analyzed(t.path());
        fs::remove_file(&a).unwrap();
        fs::remove_file(&b).unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn documents_without_expected_metadata_are_not_checked() {
        // Compatibilidad: una petición que no trae tamaño ni fecha no se revalida (y no existe el archivo).
        let t = tempdir().unwrap();
        let r = run_one(t.path(), job(1, &[3]), &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Sealed);
    }

    #[test]
    fn skip_only_skips_files_that_existed_before_the_run() {
        // Sin {n} en la plantilla los lotes 2.. caen en el mismo nombre que el 1.º, recién escrito
        // por esta corrida: no son «ya existentes», deben conservarse con sufijo.
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Skip);
        r.template = "Union".into();
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed), "{res:?}");
        let mut names: Vec<String> = fs::read_dir(t.path()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, vec!["Union (2).pdf", "Union (3).pdf", "Union.pdf"]);
    }

    #[test]
    fn overwrite_never_replaces_a_lot_sealed_by_the_same_run() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Union.pdf"), b"viejo").unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Overwrite);
        r.template = "Union".into();
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed), "{res:?}");
        // El preexistente se sobrescribe una vez (lote 1); el lote 2 no pisa al 1.
        assert_eq!(fs::read_to_string(t.path().join("Union.pdf")).unwrap(), "%PDF-1.7 fake 3");
        assert_eq!(fs::read_to_string(t.path().join("Union (2).pdf")).unwrap(), "%PDF-1.7 fake 4");
    }

    #[test]
    fn a_failed_or_skipped_lot_leaves_no_empty_subfolder() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Subfolder, Conflict::Rename);
        let (res, _) = run(&r, &Failing, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "quedó una carpeta vacía");
    }


    /// Merger que anota qué marcadores se le piden y sobre qué archivo.
    #[derive(Default)]
    struct Marking {
        calls: std::sync::Mutex<Vec<(String, bool, Vec<crate::engine::Bookmark>)>>,
        fail: bool,
    }
    impl PdfMerger for Marking {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn add_bookmarks(&self, pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.calls.lock().unwrap().push((pdf.to_string_lossy().into_owned(), pdf.exists(), marks.to_vec()));
            if self.fail {
                Err(EngineError::Corrupt("qpdf no pudo".into()))
            } else {
                Ok(())
            }
        }
    }

    fn named_job(n: u32, docs: &[(&str, u32)]) -> LotJob {
        LotJob {
            n,
            inputs: docs.iter().map(|(name, p)| MergeInput { path: format!("C:/x/{name}").into(), password: None, pages: *p, size: None, modified: None }).collect(),
            first: String::new(),
            last: String::new(),
            folder: String::new(),
        }
    }

    #[test]
    fn bookmarks_option_asks_one_mark_per_document_at_its_first_page() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("Factura ñ 1.pdf", 2), ("b.PDF", 3), ("c.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let m = Marking::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        let calls = m.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        let (path, existed, marks) = &calls[0];
        assert!(path.ends_with(".pdf.part") && *existed, "se escribe sobre el .part, antes de sellar: {path}");
        let got: Vec<(&str, u32)> = marks.iter().map(|b| (b.title.as_str(), b.page)).collect();
        assert_eq!(got, vec![("Factura ñ 1", 1), ("b", 3), ("c", 6)]);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
    }

    #[test]
    fn without_the_option_no_bookmarks_are_requested() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let m = Marking::default();
        run(&r, &m, &AtomicBool::new(false));
        assert!(m.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn a_bookmark_failure_still_seals_the_lot_but_warns_honestly() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let m = Marking { fail: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert!(res[0].warning.as_deref().is_some_and(|w| w.contains("marcadores") && w.contains("qpdf no pudo")), "{:?}", res[0].warning);
        assert!(t.path().join("Lote_001_p3.pdf").exists());
    }

    type MetaCall = (bool, Vec<(String, String)>);
    /// Merger con marcadores de origen y metadatos configurables, que anota lo que se le pide.
    #[derive(Default)]
    struct Rich {
        /// Nombre del archivo de origen -> sus marcadores (o el error al leerlos).
        outlines: std::collections::HashMap<String, Result<Vec<crate::engine::Bookmark>, String>>,
        marks: std::sync::Mutex<Vec<Vec<crate::engine::Bookmark>>>,
        meta: std::sync::Mutex<Vec<MetaCall>>,
        meta_fails: bool,
    }
    impl PdfMerger for Rich {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn add_bookmarks(&self, _pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.marks.lock().unwrap().push(marks.to_vec());
            Ok(())
        }
        fn source_outline(&self, input: &MergeInput) -> Result<Vec<crate::engine::Bookmark>, EngineError> {
            let name = input.path.file_name().unwrap().to_string_lossy().into_owned();
            match self.outlines.get(&name) {
                Some(Ok(v)) => Ok(v.clone()),
                Some(Err(e)) => Err(EngineError::Corrupt(e.clone().into())),
                None => Ok(Vec::new()),
            }
        }
        fn set_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
            self.meta.lock().unwrap().push((pdf.exists(), entries.to_vec()));
            if self.meta_fails {
                Err(EngineError::Corrupt("qpdf no pudo escribir".into()))
            } else {
                Ok(())
            }
        }
    }

    #[test]
    fn the_original_outline_of_each_document_is_nested_under_its_bookmark_with_pages_shifted_into_the_lot() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("b.pdf", 3), ("c.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let mut chapter = Bookmark::at("Capítulo 1", 2);
        chapter.open = true;
        chapter.kids = vec![Bookmark::at("Sección 1.1", 3), Bookmark::at("Fuera de rango", 9), Bookmark::at("Sin destino", 0)];
        let mut rich = Rich::default();
        rich.outlines.insert("b.pdf".into(), Ok(vec![Bookmark::at("Inicio", 1), chapter]));
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].warning, None);
        let marks = rich.marks.lock().unwrap();
        let top: Vec<(&str, u32, usize)> = marks[0].iter().map(|b| (b.title.as_str(), b.page, b.kids.len())).collect();
        assert_eq!(top, vec![("a", 1, 0), ("b", 4, 2), ("c", 7, 0)], "un marcador por documento; solo b trae los suyos");
        // b empieza en la página 4 del lote: su página 1 es la 4 y su página 2 es la 5.
        let kids = &marks[0][1].kids;
        assert_eq!((kids[0].title.as_str(), kids[0].page), ("Inicio", 4));
        assert_eq!((kids[1].title.as_str(), kids[1].page, kids[1].open), ("Capítulo 1", 5, true));
        let grand: Vec<(&str, u32)> = kids[1].kids.iter().map(|k| (k.title.as_str(), k.page)).collect();
        assert_eq!(grand, vec![("Sección 1.1", 6)].into_iter().chain([("Fuera de rango", 0), ("Sin destino", 0)]).collect::<Vec<_>>());
    }

    #[test]
    fn a_source_outline_that_cannot_be_read_only_costs_that_documents_nesting_and_warns() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 1), ("b.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let mut rich = Rich::default();
        rich.outlines.insert("a.pdf".into(), Err("estructura ilegible".into()));
        rich.outlines.insert("b.pdf".into(), Ok(vec![Bookmark::at("Uno", 1)]));
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("a.pdf") && w.contains("estructura ilegible") && w.contains("marcadores"), "{w}");
        let marks = rich.marks.lock().unwrap();
        assert_eq!(marks[0].len(), 2, "los marcadores por documento se escriben igualmente");
        assert!(marks[0][0].kids.is_empty());
        assert_eq!(marks[0][1].kids.len(), 1, "los demás documentos sí conservan los suyos");
    }

    #[test]
    fn source_outlines_are_not_read_when_bookmarks_are_off() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 1)])], Layout::Flat, Conflict::Rename);
        let mut rich = Rich::default();
        rich.outlines.insert("a.pdf".into(), Ok(vec![Bookmark::at("Uno", 1)]));
        run(&r, &rich, &AtomicBool::new(false));
        assert!(rich.marks.lock().unwrap().is_empty());
    }

    #[test]
    fn metadata_option_writes_the_lot_name_and_date_on_the_part_file() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich::default();
        use chrono::TimeZone;
        let now = chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap();
        let res = run_merge_at(&r, &rich, &AtomicBool::new(false), &mut |_| {}, now);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
        let meta = rich.meta.lock().unwrap();
        assert_eq!(meta.len(), 1);
        assert!(meta[0].0, "se escribe sobre el .part, antes de sellar");
        assert_eq!(meta[0].1, vec![("ValiLote".to_string(), "Lote_001_p3".to_string()), ("ValiFecha".to_string(), "2026-12-08".to_string())]);
    }

    #[test]
    fn the_metadata_carries_the_final_name_when_the_file_had_to_be_renamed() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich::default();
        run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(rich.meta.lock().unwrap()[0].1[0], ("ValiLote".to_string(), "Lote_001_p3 (2)".to_string()));
    }

    #[test]
    fn without_the_option_no_metadata_is_written() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let rich = Rich::default();
        run(&r, &rich, &AtomicBool::new(false));
        assert!(rich.meta.lock().unwrap().is_empty());
    }

    #[test]
    fn a_metadata_failure_still_seals_the_lot_and_says_so_next_to_any_bookmark_warning() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich { meta_fails: true, ..Default::default() };
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("metadatos") && w.contains("qpdf no pudo escribir"), "{w}");
        assert!(t.path().join("Lote_001_p3.pdf").exists());

        // Con marcadores que también fallan, los dos avisos van juntos.
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        r.bookmarks = true;
        let both = Marking { fail: true, ..Default::default() };
        // `Marking` no falla metadatos: solo se comprueba que el aviso de marcadores sigue intacto.
        let (res, _) = run(&r, &both, &AtomicBool::new(false));
        assert!(res[0].warning.as_deref().is_some_and(|w| w.contains("Se unió sin marcadores")), "{:?}", res[0].warning);
    }

    /// Merger que anota el orden de las operaciones y lo que se le pide para la hoja índice.
    #[derive(Default)]
    struct Indexing {
        order: std::sync::Mutex<Vec<&'static str>>,
        sheets: std::sync::Mutex<Vec<(crate::indexsheet::IndexSheet, bool)>>,
        marks: std::sync::Mutex<Vec<Vec<crate::engine::Bookmark>>>,
        fails: bool,
        merge_fails: bool,
    }
    impl PdfMerger for Indexing {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.merge_fails {
                return Err(EngineError::Corrupt("roto".into()));
            }
            FakeMerger.merge(i, o)
        }
        fn add_index(&self, pdf: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
            self.order.lock().unwrap().push("indice");
            self.sheets.lock().unwrap().push((sheet.clone(), pdf.exists()));
            if self.fails {
                Err(EngineError::Corrupt("sin memoria".into()))
            } else {
                Ok(crate::indexsheet::page_count(sheet.entries.len()))
            }
        }
        fn add_bookmarks(&self, _pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.order.lock().unwrap().push("marcadores");
            self.marks.lock().unwrap().push(marks.to_vec());
            Ok(())
        }
        fn set_metadata(&self, _pdf: &Path, _entries: &[(String, String)]) -> Result<(), EngineError> {
            self.order.lock().unwrap().push("metadatos");
            Ok(())
        }
    }

    #[test]
    fn the_index_sheet_lists_each_document_with_its_start_page_counting_the_sheet_itself() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("Factura ñ.PDF", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        let sheets = m.sheets.lock().unwrap();
        assert_eq!(sheets.len(), 1);
        assert!(sheets[0].1, "se antepone sobre el .part, antes de sellar");
        assert_eq!(sheets[0].0.title, "Lote_001_p6", "el título es el nombre definitivo del lote");
        assert_eq!(sheets[0].0.entries, vec![("a".to_string(), 2), ("Factura ñ".to_string(), 5)], "la hoja ocupa la página 1");
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
    }

    #[test]
    fn with_an_index_sheet_page_ranges_bookmarks_and_totals_count_it_but_the_file_name_does_not() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("b.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        // {paginas} y el límite del plan hablan de páginas de CONTENIDO: la hoja índice no altera el nombre.
        assert_eq!(res[0].file.as_deref(), Some("Lote_001_p6.pdf"));
        // El PDF real tiene una página más y todos los rangos y marcadores cuentan con ella.
        assert_eq!((res[0].pages, res[0].index_pages), (7, 1));
        let ranges: Vec<(u32, u32)> = res[0].docs.iter().map(|d| (d.start_page, d.end_page)).collect();
        assert_eq!(ranges, vec![(2, 4), (5, 7)]);
        let marks = m.marks.lock().unwrap();
        assert_eq!(marks[0].iter().map(|b| b.page).collect::<Vec<_>>(), vec![2, 5]);
        assert_eq!(*m.order.lock().unwrap(), vec!["indice", "marcadores"], "primero el índice: los marcadores se escriben sobre el PDF ya completo");
    }

    #[test]
    fn a_long_index_sheet_shifts_everything_by_its_page_count() {
        let t = tempdir().unwrap();
        let docs: Vec<(String, u32)> = (0..41).map(|i| (format!("d{i:02}.pdf"), 1)).collect();
        let refs: Vec<(&str, u32)> = docs.iter().map(|(n, p)| (n.as_str(), *p)).collect();
        let mut r = req(t.path(), vec![named_job(1, &refs)], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let (res, _) = run(&r, &Indexing::default(), &AtomicBool::new(false));
        assert_eq!((res[0].pages, res[0].index_pages), (43, 2));
        assert_eq!((res[0].docs[0].start_page, res[0].docs[40].end_page), (3, 43));
    }

    #[test]
    fn if_the_index_sheet_fails_the_lot_is_sealed_without_it_and_nothing_shifts() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing { fails: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("hoja índice") && w.contains("sin memoria"), "{w}");
        assert_eq!((res[0].pages, res[0].index_pages, res[0].docs[0].start_page), (3, 0, 1));
        assert_eq!(m.marks.lock().unwrap()[0][0].page, 1, "los marcadores no se desplazan si no hay hoja");
        assert!(t.path().join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn without_the_option_no_index_sheet_is_requested() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert!(m.sheets.lock().unwrap().is_empty());
        assert_eq!(res[0].index_pages, 0);
    }

    #[test]
    fn a_failed_lot_never_gets_an_index_sheet() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let m = Indexing { merge_fails: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(m.sheets.lock().unwrap().is_empty());
    }

    #[test]
    fn a_lot_whose_only_document_exceeds_the_limit_says_so_in_its_result() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.extras.exceeds = vec![2];
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!((res[0].exceeds, res[1].exceeds), (false, true));
    }

    #[test]
    fn each_document_reports_its_page_range_inside_the_lot() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 2), ("b.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let d: Vec<(&str, u32, u32)> = res[0].docs.iter().map(|d| (d.name.as_str(), d.start_page, d.end_page)).collect();
        assert_eq!(d, vec![("a.pdf", 1, 2), ("b.pdf", 3, 5)]);
        assert_eq!(res[0].output.as_deref().map(|p| p.ends_with("Lote_001_p5.pdf")), Some(true));
    }

    #[test]
    fn unique_path_counts_up() {
        let t = tempdir().unwrap();
        let p = t.path().join("a.pdf");
        fs::write(&p, b"x").unwrap();
        fs::write(t.path().join("a (2).pdf"), b"x").unwrap();
        assert_eq!(unique_path(&p), t.path().join("a (3).pdf"));
    }

    /// Falla solo el lote que se une en segundo lugar; los demás se unen.
    struct FailSecond(std::sync::atomic::AtomicU32);
    impl PdfMerger for FailSecond {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.0.fetch_add(1, Ordering::SeqCst) == 1 {
                Failing.merge(i, o)
            } else {
                FakeMerger.merge(i, o)
            }
        }
    }

    #[test]
    fn progress_names_the_lot_that_failed_in_the_middle_and_the_others_stay_sealed() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Rename);
        let (res, ev) = run(&r, &FailSecond(Default::default()), &AtomicBool::new(false));
        assert_eq!(res.iter().map(|l| l.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Failed, LotStatus::Sealed]);
        let last = ev.last().unwrap();
        assert_eq!(last.phase, "seal");
        let marks: Vec<(u32, LotStatus)> = last.outcomes.iter().map(|m| (m.n, m.status)).collect();
        assert_eq!(marks, [(1, LotStatus::Sealed), (2, LotStatus::Failed), (3, LotStatus::Sealed)]);
        // El fallo se anuncia en el momento en que ocurre, no al final.
        let at_failure = ev.iter().find(|p| p.phase == "seal" && p.lot == 2).unwrap();
        assert_eq!(at_failure.outcomes.iter().map(|m| m.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Failed]);
        assert_eq!(at_failure.lots_sealed, 1);
        // Mientras se une el tercero ya consta el fallo del segundo.
        let third = ev.iter().find(|p| p.phase == "merge" && p.lot == 3).unwrap();
        assert!(third.outcomes.iter().any(|m| m.n == 2 && m.status == LotStatus::Failed));
    }

    #[test]
    fn progress_reports_a_skipped_lot_as_skipped_not_failed() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Skip);
        let (_, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let marks: Vec<LotStatus> = ev.last().unwrap().outcomes.iter().map(|m| m.status).collect();
        assert_eq!(marks, [LotStatus::Skipped, LotStatus::Sealed]);
    }

    #[test]
    fn the_run_announces_its_real_phases_in_order() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3, 2]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (_, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let mut seq: Vec<(String, u32)> = ev.iter().map(|p| (p.phase.clone(), p.lot)).collect();
        seq.dedup();
        let want: Vec<(String, u32)> = [("analyze", 0), ("group", 0), ("merge", 1), ("seal", 1), ("merge", 2), ("seal", 2)].iter().map(|(p, n)| ((*p).to_owned(), *n)).collect();
        assert_eq!(seq, want);
        assert!(ev[0].outcomes.is_empty() && ev[0].pct == 0.0, "al analizar no hay nada unido");
        let started = ev.iter().find(|p| p.phase == "merge" && p.lot == 2).unwrap();
        assert_eq!((started.pdfs_done, started.pages_done, started.lots_sealed), (2, 5, 1));
    }

    #[test]
    fn the_index_sheet_step_is_announced_only_when_the_option_is_on() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let (_, off) = run(&r, &Rich::default(), &AtomicBool::new(false));
        assert!(off.iter().all(|p| p.phase != "index"));
        r.extras.index_sheet = true;
        let (_, on) = run(&r, &Rich::default(), &AtomicBool::new(false));
        let phases: Vec<&str> = on.iter().map(|p| p.phase.as_str()).collect();
        let (m, i, s) = (phases.iter().position(|p| *p == "merge"), phases.iter().position(|p| *p == "index"), phases.iter().position(|p| *p == "seal"));
        assert!(m < i && i < s, "{phases:?}");
    }

    #[test]
    fn progress_after_summarises_the_results_for_the_closing_phases() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FailSecond(Default::default()), &AtomicBool::new(false));
        let p = progress_after(&r, &res, "reports");
        assert_eq!((p.phase.as_str(), p.lot, p.lots_total, p.lots_sealed, p.pdfs_done), ("reports", 2, 2, 1, 2));
        assert_eq!(p.outcomes.len(), 2);
        assert!((p.pct - 1.0).abs() < 1e-9);
        assert_eq!(progress_after(&r, &[], "save").lot, 0);
    }

    #[test]
    fn a_progress_without_outcomes_still_deserializes() {
        let p: Progress = serde_json::from_str(r#"{"phase":"merge","lot":1,"lotsTotal":1,"pdfsDone":0,"pagesDone":0,"lotsSealed":0,"pct":0.0}"#).unwrap();
        assert!(p.outcomes.is_empty());
    }

    // ---------------------------------------------------------------------------------------------
    // Re-corte por peso real
    // ---------------------------------------------------------------------------------------------

    /// Motor de prueba con peso controlado: cada archivo pesa `fixed + páginas × per_page` bytes.
    #[derive(Default)]
    struct SizedMerger {
        per_page: u64,
        fixed: u64,
        calls: std::sync::atomic::AtomicU32,
        /// Llamada (desde 1) en la que se cancela / falla; 0 = nunca.
        cancel_on: u32,
        fail_on: u32,
    }

    impl SizedMerger {
        fn new(per_page: u64) -> Self {
            Self { per_page, ..Self::default() }
        }
    }

    impl PdfMerger for SizedMerger {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            self.merge_cancellable(i, o, &AtomicBool::new(false))
        }

        fn merge_cancellable(&self, i: &[MergeInput], o: &Path, _c: &AtomicBool) -> Result<u32, EngineError> {
            let call = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
            let pages: u32 = i.iter().map(|x| x.pages).sum();
            let mut body = b"%PDF-1.7 ".to_vec();
            body.resize((self.fixed + u64::from(pages) * self.per_page) as usize, b'x');
            fs::write(o, body).unwrap();
            if call == self.cancel_on {
                return Err(EngineError::Cancelled);
            }
            if call == self.fail_on {
                return Err(EngineError::Io("disco lleno".into()));
            }
            Ok(pages)
        }
    }

    /// Una petición con límite de peso `max` y el re-corte encendido.
    fn weighted(dest: &Path, lots: Vec<LotJob>, layout: Layout, max: u64) -> MergeRequest {
        let mut r = req(dest, lots, layout, Conflict::Rename);
        r.extras.rules.max_bytes = Some(max);
        r
    }

    fn files_in(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    fn doc_names(rs: &[LotResult]) -> Vec<String> {
        rs.iter().flat_map(|r| r.docs.iter().map(|d| d.name.clone())).collect()
    }

    #[test]
    fn a_lot_over_the_weight_limit_is_recut_and_each_part_fits() {
        let t = tempdir().unwrap();
        // 6 documentos de 5 páginas: 30 páginas × 100 B = 3000 B; el límite son 2500 B.
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 2, "{res:?}");
        assert!(res.iter().all(|x| x.status == LotStatus::Sealed && x.bytes <= 2500 && x.n == 1), "{res:?}");
        assert_eq!((res[0].part, res[1].part), (1, 2));
        let info = res[0].recut.as_ref().expect("la parte inicial lleva la información");
        assert_eq!((info.parts, info.attempts, info.head, info.first_bytes, info.limit_bytes), (2, 1, true, 3000, 2500));
        assert!(!res[1].recut.as_ref().unwrap().head);
        assert_eq!(doc_names(&res), (0..6).map(|i| format!("d1_{i}.pdf")).collect::<Vec<_>>(), "ningún documento se pierde ni se repite, en su orden");
        assert_eq!(res[0].docs.len() + res[1].docs.len(), 6);
        // Un re-corte exitoso no es un aviso.
        assert!(res.iter().all(|x| x.warning.is_none() && x.warning_msgs.is_empty()));
    }

    #[test]
    fn the_tail_part_is_named_with_a_letter_and_other_lots_keep_their_numbers() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[2]), job(2, &[5, 5, 5, 5, 5, 5]), job(3, &[2])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        let files: Vec<_> = res.iter().map(|x| x.file.clone().unwrap()).collect();
        assert_eq!(files, ["Lote_001_p2.pdf", "Lote_002_p20.pdf", "Lote_002b_p10.pdf", "Lote_003_p2.pdf"]);
        assert_eq!(res.iter().map(|x| (x.n, x.part)).collect::<Vec<_>>(), [(1, 1), (2, 1), (2, 2), (3, 1)]);
        assert!(res[0].recut.is_none() && res[3].recut.is_none(), "los demás lotes no cambian");
        assert_eq!(files_in(t.path()), ["Lote_001_p2.pdf", "Lote_002_p20.pdf", "Lote_002b_p10.pdf", "Lote_003_p2.pdf"]);
    }

    #[test]
    fn a_single_document_over_the_limit_is_sealed_with_a_warning_and_not_recut() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert!(res[0].recut.is_none());
        assert_eq!(res[0].warning_msgs.first().map(|m| m.code.as_str()), Some("engine.recut.singleDoc"));
        assert!(res[0].warning.as_deref().unwrap().contains("un solo documento"), "{:?}", res[0].warning);
    }

    #[test]
    fn a_single_document_already_marked_as_exceeding_does_not_get_a_second_warning() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        r.extras.exceeds = vec![1];
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert!(res[0].warning.is_none() && res[0].exceeds);
    }

    #[test]
    fn after_two_retries_the_last_attempt_is_sealed_with_a_warning() {
        let t = tempdir().unwrap();
        // Cada archivo pesa de más pase lo que pase (coste fijo mayor que el límite).
        let merger = SizedMerger { per_page: 10, fixed: 2600, ..SizedMerger::default() };
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(merger.calls.load(Ordering::SeqCst), 3 + 2, "3 uniones del lote y, tras el tope de la corrida, 1 por cada cola");
        assert!(res.iter().all(|x| x.status == LotStatus::Sealed));
        let head = &res[0];
        assert_eq!(head.warning_msgs.first().map(|m| (m.code.as_str(), m.params["attempts"].as_str())), Some(("engine.recut.stillOver", "2")));
        assert!(head.warning.as_deref().unwrap().contains("tras 2 reintentos"), "{:?}", head.warning);
        // Las colas no tienen presupuesto de corrida: se sellan con el aviso del tope.
        assert!(res[1..].iter().all(|x| x.warning_msgs.iter().any(|m| m.code == "engine.recut.capped")), "{res:?}");
        assert_eq!(doc_names(&res).len(), 8);
        assert!(files_in(t.path()).iter().all(|f| !f.ends_with(".part")));
    }

    #[test]
    fn recut_by_weight_off_never_splits_but_warns() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        r.extras.rules.recut_by_weight = false;
        let merger = SizedMerger::new(100);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(res.len(), 1);
        assert_eq!(merger.calls.load(Ordering::SeqCst), 1);
        assert!(res[0].recut.is_none());
        assert_eq!(res[0].warning_msgs[0].code, "engine.recut.off");
    }

    #[test]
    fn no_weight_limit_means_no_recut_and_no_extra_warning() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, Conflict::Rename);
        let merger = SizedMerger::new(100_000);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!((res.len(), merger.calls.load(Ordering::SeqCst)), (1, 1));
        assert!(res[0].warning.is_none() && res[0].recut.is_none());
    }

    #[test]
    fn a_lot_exactly_at_the_limit_is_not_recut() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5])], Layout::Flat, 1000);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 1, "pesa 1000 y el límite es 1000: no supera");
    }

    #[test]
    fn a_recut_leaves_no_part_file_or_empty_folder() {
        for layout in [Layout::Flat, Layout::Subfolder] {
            let t = tempdir().unwrap();
            let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], layout, 2500);
            let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
            assert_eq!(res.len(), 2);
            let mut stack = vec![t.path().to_path_buf()];
            let mut pdfs = 0;
            while let Some(d) = stack.pop() {
                let entries: Vec<_> = fs::read_dir(&d).unwrap().flatten().collect();
                assert!(d == t.path() || !entries.is_empty(), "carpeta vacía: {d:?}");
                for e in entries {
                    let p = e.path();
                    assert!(!p.to_string_lossy().ends_with(".part"), "quedó {p:?}");
                    if p.is_dir() {
                        stack.push(p);
                    } else {
                        pdfs += 1;
                    }
                }
            }
            assert_eq!(pdfs, 2);
            if layout == Layout::Subfolder {
                assert!(t.path().join("Lote_001b_p10").join("Lote_001b_p10.pdf").exists());
                assert!(t.path().join("Lote_001_p20").join("Lote_001_p20.pdf").exists());
            }
        }
    }

    #[test]
    fn cancelling_during_a_retry_leaves_nothing_and_reports_nothing_for_that_lot() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Subfolder, 2500);
        let merger = SizedMerger { per_page: 100, cancel_on: 2, ..SizedMerger::default() };
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert!(res.is_empty(), "{res:?}");
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "ni .part ni carpetas");
    }

    #[test]
    fn cancelling_while_the_tail_is_merged_keeps_the_sealed_head_and_reports_the_run_as_incomplete() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let merger = SizedMerger { per_page: 100, cancel_on: 3, ..SizedMerger::default() };
        let mut results = Vec::new();
        let complete = run_merge_into(&r, &merger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, chrono::Local::now(), &mut results);
        assert!(!complete);
        assert_eq!(results.len(), 1);
        assert_eq!(files_in(t.path()), ["Lote_001_p20.pdf"]);
    }

    #[test]
    fn a_failed_retry_does_not_seal_the_overweight_first_attempt() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let merger = SizedMerger { per_page: 100, fail_on: 2, ..SizedMerger::default() };
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(res[0].error.as_deref().unwrap().contains("disco lleno"));
        assert!(files_in(t.path()).iter().all(|f| f.ends_with(".pdf") && f != "Lote_001_p30.pdf"), "{:?}", files_in(t.path()));
        assert!(!t.path().join("Lote_001_p30.pdf").exists());
    }

    #[test]
    fn a_skip_conflict_on_the_tail_name_skips_only_that_part() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001b_p10.pdf"), b"viejo").unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        r.conflict = Conflict::Skip;
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.iter().map(|x| x.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Skipped]);
        assert_eq!(fs::read(t.path().join("Lote_001b_p10.pdf")).unwrap(), b"viejo");
    }

    #[test]
    fn progress_reports_the_recut_phase_and_a_growing_total() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5]), job(2, &[2])], Layout::Flat, 2500);
        let (res, ev) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        let cut = ev.iter().find(|p| p.phase == "recut").expect("anuncia el re-corte");
        assert_eq!((cut.lot, cut.lots_total, cut.extra_lots), (1, 3, 1));
        assert!(ev.iter().filter(|p| p.phase == "merge").all(|p| p.extra_lots == 0 || p.lot == 2));
        let last = ev.last().unwrap();
        assert_eq!((last.lots_total, last.extra_lots, last.lots_sealed), (3, 1, 3));
        assert_eq!(last.outcomes.iter().map(|m| (m.n, m.part)).collect::<Vec<_>>(), [(1, 1), (1, 2), (2, 1)]);
        assert!((last.pct - 1.0).abs() < 1e-9 && last.pdfs_done == 7);
        let p = progress_after(&r, &res, "reports");
        assert_eq!((p.lots_total, p.extra_lots, p.lots_sealed, p.pdfs_done), (3, 1, 3, 7), "los documentos del lote re-cortado cuentan una vez");
    }

    #[test]
    fn choose_cut_always_keeps_at_least_one_and_moves_at_least_one() {
        // Generador congruencial con semilla fija: 200 casos reproducibles.
        let mut seed = 0x2545_f491_u64;
        let mut next = move |m: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % m
        };
        for _ in 0..200 {
            let len = 2 + next(12) as usize;
            let sizes: Vec<u64> = (0..len).map(|_| 1 + next(5_000_000)).collect();
            let est: u64 = sizes.iter().sum();
            let limit = 1 + next(est);
            let real = est + next(est / 4 + 1);
            for attempt in [1, 2] {
                let keep = choose_cut(&sizes, real, limit, next(11) as u32, attempt);
                assert!((1..len).contains(&keep), "keep={keep} len={len} sizes={sizes:?} real={real} limit={limit}");
            }
        }
    }

    #[test]
    fn choose_cut_keeps_more_documents_when_the_limit_grows() {
        let sizes = [4_000_000_u64; 8];
        let real = 33_000_000;
        let keeps: Vec<usize> = [8_000_000_u64, 12_000_000, 16_000_000, 24_000_000, 30_000_000].iter().map(|w| choose_cut(&sizes, real, *w, 5, 1)).collect();
        assert!(keeps.windows(2).all(|p| p[0] <= p[1]), "{keeps:?}");
        assert_eq!(keeps[0], 1);
        assert!(*keeps.last().unwrap() <= 7);
    }

    #[test]
    fn choose_cut_moves_just_the_last_document_when_the_excess_is_small() {
        let sizes = [2_000_000_u64; 5];
        assert_eq!(choose_cut(&sizes, 10_300_000, 10_000_000, 0, 1), 4);
    }

    #[test]
    fn choose_cut_never_trusts_a_ratio_below_one_and_the_second_try_is_more_conservative() {
        let sizes = [3_000_000_u64; 4];
        // El PDF pesó MENOS que los originales: se trata como proporción 1 (nunca se corta de más el primer intento).
        assert_eq!(choose_cut(&sizes, 9_000_000, 9_000_000, 0, 1), 2);
        assert_eq!(choose_cut(&sizes, 1, 9_000_000, 0, 1), 2);
        assert!(choose_cut(&sizes, 12_500_000, 10_000_000, 0, 2) <= choose_cut(&sizes, 12_500_000, 10_000_000, 0, 1));
        assert_eq!(choose_cut(&[5], 9, 3, 0, 1), 1);
    }

    #[test]
    fn a_request_without_the_new_fields_deserializes_with_recut_on_and_spanish() {
        let r: crate::report::Rules = serde_json::from_str(r#"{"maxPages":null,"maxBytes":1000,"slackPercent":5,"order":"","descending":false}"#).unwrap();
        assert!(r.recut_by_weight);
        let e: crate::report::Extras = serde_json::from_str("{}").unwrap();
        assert_eq!(e.locale, "es");
        assert!(e.rules.recut_by_weight);
        let m: LotMark = serde_json::from_str(r#"{"n":2,"status":"sealed"}"#).unwrap();
        assert_eq!(m.part, 1);
        let p: Progress = serde_json::from_str(r#"{"phase":"merge","lot":1,"lotsTotal":1,"pdfsDone":0,"pagesDone":0,"lotsSealed":0,"pct":0.0}"#).unwrap();
        assert_eq!(p.extra_lots, 0);
    }

    #[test]
    fn warnings_come_with_codes_and_render_in_the_language_of_the_request() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        r.extras.locale = "en".into();
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert!(res[0].warning.as_deref().unwrap().contains("single document"), "{:?}", res[0].warning);
        assert_eq!(res[0].warning_msgs[0].params["real"], "4000");
    }
}
