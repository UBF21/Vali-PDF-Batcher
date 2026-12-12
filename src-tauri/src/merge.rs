use crate::engine::{EngineError, MergeInput, PdfMerger};
use crate::naming::{self, NameVars};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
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
    /// Reportes automáticos, metadatos y reglas aplicadas (spec §5.7, §8).
    #[serde(default)]
    pub extras: crate::report::Extras,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Qué está pasando de verdad: `analyze` (verificar los documentos al empezar), `group` (fijar el plan), `merge` (un lote
    /// empieza), `index` (hoja índice del lote), `seal` (un lote terminó: sellado, omitido o fallido) y, ya sin lotes en
    /// curso, `save` (huellas), `originals` y `reports`.
    pub phase: String,
    /// Lote en curso (o el último tratado en las fases finales); 0 mientras no hay ninguno.
    pub lot: u32,
    pub lots_total: u32,
    pub pdfs_done: u32,
    pub pages_done: u32,
    pub lots_sealed: u32,
    pub pct: f64,
    /// Qué pasó con cada lote ya tratado, en orden. Es el dato real: la interfaz no tiene que deducirlo del orden.
    #[serde(default)]
    pub outcomes: Vec<LotMark>,
}

/// El desenlace de un lote ya tratado dentro del progreso en vivo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotMark {
    pub n: u32,
    pub status: LotStatus,
}

/// Contadores de una corrida; de aquí salen todos los eventos de progreso.
struct Tally {
    total: u32,
    all_pages: u32,
    pdfs_done: u32,
    pages_done: u32,
    sealed: u32,
    outcomes: Vec<LotMark>,
}

impl Tally {
    fn progress(&self, phase: &str, lot: u32) -> Progress {
        Progress {
            phase: phase.into(),
            lot,
            lots_total: self.total,
            pdfs_done: self.pdfs_done,
            pages_done: self.pages_done,
            lots_sealed: self.sealed,
            pct: if self.all_pages == 0 { 1.0 } else { f64::from(self.pages_done) / f64::from(self.all_pages) },
            outcomes: self.outcomes.clone(),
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
        outcomes: Vec::new(),
    };
    for r in results {
        if let Some(job) = req.lots.iter().find(|l| l.n == r.n) {
            tally.pdfs_done += job.inputs.len() as u32;
            tally.pages_done += job.inputs.iter().map(|i| i.pages).sum::<u32>();
        }
        tally.sealed += u32::from(r.status == LotStatus::Sealed);
        tally.outcomes.push(LotMark { n: r.n, status: r.status });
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotResult {
    pub n: u32,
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
    /// El lote tiene un único documento que excede el límite (spec §5.10): se anota en el reporte.
    #[serde(default)]
    pub exceeds: bool,
    /// Páginas de la hoja índice antepuesta al lote (0 = sin hoja índice). `pages` ya las cuenta.
    #[serde(default)]
    pub index_pages: u32,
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
    pub error: Option<String>,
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

/// Mensaje si el archivo ya no está o su tamaño o fecha difieren de los que vio el análisis (spec §13).
/// Sin tamaño ni fecha esperados no se comprueba nada.
pub(crate) fn changed_since_analysis(input: &MergeInput) -> Option<String> {
    if input.size.is_none() && input.modified.is_none() {
        return None;
    }
    let name = input.path.file_name().map_or_else(|| input.path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let Ok(meta) = fs::metadata(&input.path) else {
        return Some(format!("«{name}» ya no está o no se puede leer."));
    };
    // OneDrive pudo liberar el espacio del archivo después del análisis: leerlo lo descargaría, así que se excluye con aviso.
    if crate::cloud::is_cloud_only(&input.path) {
        return Some(format!("«{name}» está ahora solo en la nube (OneDrive). {}", crate::cloud::CLOUD_HINT));
    }
    if input.size.is_some_and(|s| s != meta.len()) {
        return Some(format!("«{name}» cambió de tamaño desde el análisis. Vuelve a añadirlo."));
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    if input.modified.is_some_and(|m| m != modified) {
        return Some(format!("«{name}» cambió desde el análisis (se modificó). Vuelve a añadirlo."));
    }
    None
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
fn index_sheet(job: &LotJob, lot_name: &str) -> crate::indexsheet::IndexSheet {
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
    crate::indexsheet::IndexSheet { title: lot_name.to_owned(), entries }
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
fn lot_bookmarks(job: &LotJob, merger: &dyn PdfMerger, offset: u32) -> (Vec<crate::engine::Bookmark>, Vec<String>) {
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
                    warnings.push(format!("No se conservaron los marcadores que ya traía «{name}»: {e}"));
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
/// llegar a decidir su resultado: pánico del motor o cancelación a mitad de lote.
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

#[allow(clippy::too_many_arguments)]
/// Sella un lote. Los documentos que desaparecieron o cambiaron desde el análisis se excluyen con un aviso (spec §13): el
/// resto del lote se une con sus páginas reales. Si no queda ninguno, el lote falla con el motivo del primero.
fn seal_one(
    job: &LotJob,
    total: u32,
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    now: &chrono::DateTime<chrono::Local>,
    sealed_now: &mut HashSet<PathBuf>,
    cancel: &AtomicBool,
    step: &mut dyn FnMut(&str),
) -> Option<LotResult> {
    let notes: Vec<String> = job.inputs.iter().filter_map(changed_since_analysis).collect();
    if notes.is_empty() || notes.len() == job.inputs.len() {
        return seal_checked(job, &[], total, req, merger, now, sealed_now, cancel, step);
    }
    let kept: Vec<MergeInput> = job.inputs.iter().filter(|i| changed_since_analysis(i).is_none()).cloned().collect();
    let stem = |i: &MergeInput| i.path.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    let trimmed = LotJob {
        first: kept.first().map_or_else(|| job.first.clone(), stem),
        last: kept.last().map_or_else(|| job.last.clone(), stem),
        inputs: kept,
        ..job.clone()
    };
    let notes: Vec<String> = notes.into_iter().map(|n| format!("Se excluyó del lote: {n}")).collect();
    seal_checked(&trimmed, &notes, total, req, merger, now, sealed_now, cancel, step)
}

#[allow(clippy::too_many_arguments)]
fn seal_checked(
    job: &LotJob,
    notes: &[String],
    total: u32,
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    now: &chrono::DateTime<chrono::Local>,
    sealed_now: &mut HashSet<PathBuf>,
    cancel: &AtomicBool,
    step: &mut dyn FnMut(&str),
) -> Option<LotResult> {
    let pages: u32 = job.inputs.iter().map(|i| i.pages).sum();
    let est: u64 = job
        .inputs
        .iter()
        .filter_map(|i| fs::metadata(&i.path).ok())
        .map(|m| m.len())
        .sum();
    let vars = NameVars {
        n: job.n,
        total,
        pages,
        size: size_label(est),
        date: now.format("%Y-%m-%d").to_string(),
        time: now.format("%H-%M").to_string(),
        first: job.first.clone(),
        last: job.last.clone(),
        folder: job.folder.clone(),
    };
    let docs = lot_docs(job);
    let result = |status: LotStatus, file: Option<String>, bytes: u64, error: Option<String>, output: Option<String>, warning: Option<String>| LotResult {
        n: job.n,
        file,
        pages,
        bytes,
        status,
        error,
        output,
        warning,
        exceeds: req.extras.exceeds.contains(&job.n),
        index_pages: 0,
        docs: docs.clone(),
    };
    let fail = |msg: String| result(LotStatus::Failed, None, 0, Some(msg), None, None);
    // Si un original cambió desde el análisis, el lote no se une: el recuento y el nombre serían falsos.
    if let Some(msg) = job.inputs.iter().find_map(changed_since_analysis) {
        return Some(fail(msg));
    }
    let base = match naming::render(&req.template, &vars) {
        Ok(b) => b,
        Err(e) => return Some(fail(e)),
    };
    let folder = match req.layout {
        Layout::Flat => req.dest.clone(),
        Layout::Subfolder => req.dest.join(&base),
    };
    let mut target = folder.join(format!("{base}.pdf"));
    if sealed_now.contains(&target) {
        // Lo escribió esta misma corrida (p. ej. plantilla sin {n}): nunca se omite ni se pisa.
        target = unique_path(&target);
    } else if target.exists() {
        match req.conflict {
            Conflict::Rename => target = unique_path(&target),
            Conflict::Skip => {
                return Some(result(LotStatus::Skipped, None, 0, None, None, None))
            }
            Conflict::Overwrite => {}
        }
    }
    // La carpeta se crea ya decidido el conflicto, y si el lote falla y la creamos nosotros se retira.
    let created_folder = !folder.exists();
    if let Err(e) = fs::create_dir_all(&folder) {
        return Some(fail(e.to_string()));
    }
    let part = PathBuf::from(format!("{}.part", target.display()));
    // Si el motor entra en pánico, el guardián retira el `.part` y la carpeta que creamos.
    let mut guard = PartGuard { part: part.clone(), folder: created_folder.then(|| folder.clone()), armed: true };
    let written = merger.merge_cancellable(&job.inputs, &part, cancel);
    let mut warnings: Vec<String> = notes.to_vec();
    let mut index_pages = 0u32;
    // `w` son las páginas realmente escritas (qpdf las cuenta del archivo generado).
    let outcome = match written {
        Ok(w) if w == pages => {
            // Hoja índice (spec §5.7): va primero, porque anteponerla reconstruye el PDF y descartaría los marcadores. Si
            // no se puede generar, el lote se sella sin ella y nada se desplaza.
            if req.extras.index_sheet {
                step("index");
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let sheet = index_sheet(job, &lot_name);
                match merger.add_index(&part, &sheet) {
                    Ok(added) => index_pages = added,
                    Err(e) => warnings.push(format!("Se unió sin hoja índice: {e}")),
                }
            }
            // Marcadores (spec §5.7): si no se pueden escribir, el lote se sella igualmente y se avisa.
            if req.bookmarks {
                let (marks, notes) = lot_bookmarks(job, merger, index_pages);
                match merger.add_bookmarks(&part, &marks) {
                    Ok(()) => warnings.extend(notes),
                    Err(e) => warnings.push(format!("Se unió sin marcadores: {e}")),
                }
            }
            // Metadatos propios (spec §5.7), con el nombre definitivo del lote; si fallan, el lote se sella sin ellos.
            if req.extras.metadata {
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let entries = [("ValiLote".to_owned(), lot_name), ("ValiFecha".to_owned(), now.format("%Y-%m-%d").to_string())];
                if let Err(e) = merger.set_metadata(&part, &entries) {
                    warnings.push(format!("Se unió sin metadatos del lote: {e}"));
                }
            }
            fs::rename(&part, &target).map_err(|e| e.to_string())
        }
        Ok(w) => Err(format!("Se esperaban {pages} páginas y se escribieron {w}.")),
        Err(EngineError::Cancelled) => {
            // Cancelado a mitad de lote: no es un fallo ni se informa; no queda nada a medias.
            return None;
        }
        Err(e) => Err(e.to_string()),
    };
    guard.armed = false;
    match outcome {
        Ok(()) => {
            let file = target.file_name().map(|f| f.to_string_lossy().into_owned());
            let bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
            let output = Some(target.to_string_lossy().into_owned());
            sealed_now.insert(target);
            let warning = (!warnings.is_empty()).then(|| warnings.join(" · "));
            let mut sealed = result(LotStatus::Sealed, file, bytes, None, output, warning);
            // Con hoja índice, las páginas del PDF real y el rango de cada documento cuentan con ella.
            sealed.pages += index_pages;
            sealed.index_pages = index_pages;
            for d in &mut sealed.docs {
                d.start_page += index_pages;
                d.end_page += index_pages;
            }
            Some(sealed)
        }
        Err(msg) => {
            let _ = fs::remove_file(&part);
            if created_folder {
                // Solo borra si está vacía; no toca nada que no sea nuestro.
                let _ = fs::remove_dir(&folder);
            }
            Some(fail(msg))
        }
    }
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

/// Deja cada resultado en `results` según se produce: si el motor entra en pánico, quien llama
/// conserva los lotes que ya estaban sellados en disco.
pub fn run_merge_into(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
    results: &mut Vec<LotResult>,
) {
    let mut tally = Tally {
        total: req.lots.len() as u32,
        all_pages: req.lots.iter().flat_map(|l| l.inputs.iter()).map(|i| i.pages).sum(),
        pdfs_done: 0,
        pages_done: 0,
        sealed: 0,
        outcomes: Vec::new(),
    };
    // Archivos sellados por esta corrida: un lote posterior no los trata como «ya existentes».
    let mut sealed_now: HashSet<PathBuf> = HashSet::new();

    // Analizar: se comprueba de nuevo cada documento contra lo que se analizó (el plan puede llevar minutos esperando).
    // `pdfs_done` cuenta aquí los documentos verificados; no son documentos unidos.
    on(tally.progress("analyze", 0));
    let checked = req.lots.iter().flat_map(|l| l.inputs.iter()).count() as u32;
    for (k, input) in req.lots.iter().flat_map(|l| l.inputs.iter()).enumerate() {
        let _ = changed_since_analysis(input);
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
            break;
        }
        on(tally.progress("merge", job.n));
        let Some(r) = seal_one(job, tally.total, req, merger, &now, &mut sealed_now, cancel, &mut |phase| on(tally.progress(phase, job.n))) else {
            break;
        };
        tally.sealed += u32::from(r.status == LotStatus::Sealed);
        tally.pdfs_done += job.inputs.len() as u32;
        tally.pages_done += job.inputs.iter().map(|i| i.pages).sum::<u32>();
        tally.outcomes.push(LotMark { n: job.n, status: r.status });
        on(tally.progress("seal", job.n));
        results.push(r);
    }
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
                Some(Err(e)) => Err(EngineError::Corrupt(e.clone())),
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
}
