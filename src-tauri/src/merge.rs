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
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: String,
    pub lot: u32,
    pub lots_total: u32,
    pub pdfs_done: u32,
    pub pages_done: u32,
    pub lots_sealed: u32,
    pub pct: f64,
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
                original: None,
            }
        })
        .collect()
}

/// Un marcador por documento: su nombre sin extensión, en su primera página dentro del lote.
fn lot_bookmarks(job: &LotJob) -> Vec<crate::engine::Bookmark> {
    let mut page = 1u32;
    job.inputs
        .iter()
        .map(|i| {
            let title = i.path.file_stem().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
            let mark = crate::engine::Bookmark { title, page };
            page += i.pages;
            mark
        })
        .collect()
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

fn seal_one(
    job: &LotJob,
    total: u32,
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    now: &chrono::DateTime<chrono::Local>,
    sealed_now: &mut HashSet<PathBuf>,
    cancel: &AtomicBool,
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
    let mut warning: Option<String> = None;
    // `w` son las páginas realmente escritas (qpdf las cuenta del archivo generado).
    let outcome = match written {
        Ok(w) if w == pages => {
            // Marcadores (spec §5.7): si no se pueden escribir, el lote se sella igualmente y se avisa.
            if req.bookmarks {
                if let Err(e) = merger.add_bookmarks(&part, &lot_bookmarks(job)) {
                    warning = Some(format!("Se unió sin marcadores: {e}"));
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
            Some(result(LotStatus::Sealed, file, bytes, None, output, warning))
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
    let total = req.lots.len() as u32;
    let all_pages: u32 = req.lots.iter().flat_map(|l| l.inputs.iter()).map(|i| i.pages).sum();
    // Archivos sellados por esta corrida: un lote posterior no los trata como «ya existentes».
    let mut sealed_now: HashSet<PathBuf> = HashSet::new();
    let (mut pdfs_done, mut pages_done, mut sealed) = (0u32, 0u32, 0u32);

    for job in &req.lots {
        // La pausa se respeta entre lotes; cancelar la interrumpe.
        while pause.load(Ordering::SeqCst) && !cancel.load(Ordering::SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        if cancel.load(Ordering::SeqCst) {
            break;
        }
        let Some(r) = seal_one(job, total, req, merger, &now, &mut sealed_now, cancel) else {
            break;
        };
        if r.status == LotStatus::Sealed {
            sealed += 1;
        }
        pdfs_done += job.inputs.len() as u32;
        pages_done += job.inputs.iter().map(|i| i.pages).sum::<u32>();
        on(Progress {
            phase: "merge".into(),
            lot: job.n,
            lots_total: total,
            pdfs_done,
            pages_done,
            lots_sealed: sealed,
            pct: if all_pages == 0 { 1.0 } else { f64::from(pages_done) / f64::from(all_pages) },
        });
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
}
