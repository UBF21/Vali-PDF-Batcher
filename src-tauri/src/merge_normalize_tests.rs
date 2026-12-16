//! Pruebas del paso «normalizar el tamaño» dentro de la unión de un lote (spec F §3.2): orden de pasos, fallo, mejor esfuerzo, hoja
//! índice con el tamaño objetivo y tamaño de «la primera página» fijado una vez por lote aunque se re-corte por peso.
use crate::engine::{
    EncryptSpec, EngineError, FakeMerger, FitMode, Inspected, MergeInput, NormalizeSpec, PageInfo, PageTarget, PdfMerger, PdfReader,
};
use crate::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest, OriginalsMode};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

/// Lector de PDFium de mentira: solo sabe el tamaño de la primera página y cuántas veces se le preguntó.
struct FirstReader {
    size: (f32, f32),
    asked: AtomicU32,
}

impl PdfReader for FirstReader {
    fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
        Ok(Inspected { pages: 1 })
    }

    fn page_info(&self, _: &Path, _: Option<&str>) -> Result<PageInfo, EngineError> {
        self.asked.fetch_add(1, Ordering::SeqCst);
        Ok(PageInfo { pages: 1, width_pt: self.size.0, height_pt: self.size.1, version: None })
    }
}

/// Motor de mentira que anota el orden de los pasos y lo que se le pide.
struct Spy {
    log: Mutex<Vec<&'static str>>,
    specs: Mutex<Vec<NormalizeSpec>>,
    sheets: Mutex<Vec<Option<(f64, f64)>>>,
    treated: u32,
    fail: bool,
    cancel_inside: bool,
    per_page: usize,
    reader: Option<FirstReader>,
}

impl Spy {
    fn new() -> Self {
        Self { log: Mutex::default(), specs: Mutex::default(), sheets: Mutex::default(), treated: 0, fail: false, cancel_inside: false, per_page: 0, reader: None }
    }

    fn with_first(mut self, w: f32, h: f32) -> Self {
        self.reader = Some(FirstReader { size: (w, h), asked: AtomicU32::new(0) });
        self
    }

    fn note(&self, what: &'static str) {
        self.log.lock().unwrap().push(what);
    }

    fn steps(&self) -> Vec<&'static str> {
        self.log.lock().unwrap().clone()
    }
}

impl PdfMerger for Spy {
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        self.note("unir");
        let pages = FakeMerger.merge(inputs, output)?;
        if self.per_page > 0 {
            std::fs::write(output, vec![b'x'; pages as usize * self.per_page]).map_err(|e| EngineError::Io(e.to_string().into()))?;
        }
        Ok(pages)
    }

    fn normalize_pages(&self, _: &Path, spec: &NormalizeSpec, _: &AtomicBool) -> Result<u32, EngineError> {
        self.note("normalizar");
        self.specs.lock().unwrap().push(*spec);
        if self.cancel_inside {
            return Err(EngineError::Cancelled);
        }
        if self.fail {
            return Err(EngineError::Corrupt("página rota".into()));
        }
        Ok(self.treated)
    }

    fn add_index(&self, _: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
        self.note("indice");
        self.sheets.lock().unwrap().push(sheet.page);
        Ok(crate::indexsheet::page_count(sheet.entries.len()))
    }

    fn add_bookmarks(&self, _: &Path, _: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
        self.note("marcadores");
        Ok(())
    }

    fn set_metadata(&self, _: &Path, _: &[(String, String)]) -> Result<(), EngineError> {
        self.note("metadatos");
        Ok(())
    }

    fn encrypt(&self, pdf: &Path, spec: &EncryptSpec, cancel: &AtomicBool) -> Result<(), EngineError> {
        self.note("cifrar");
        FakeMerger.encrypt(pdf, spec, cancel)
    }

    fn verify_encrypted(&self, pdf: &Path, spec: &EncryptSpec, pages: u32) -> Result<(), EngineError> {
        FakeMerger.verify_encrypted(pdf, spec, pages)
    }

    fn verify_reader(&self) -> Option<&dyn PdfReader> {
        self.reader.as_ref().map(|r| r as &dyn PdfReader)
    }
}

fn job(n: u32, pages: &[u32]) -> LotJob {
    LotJob {
        n,
        inputs: pages.iter().enumerate().map(|(i, p)| MergeInput::plain(format!("d{n}_{i}.pdf"), None, *p)).collect(),
        first: format!("d{n}_0"),
        last: format!("d{n}_end"),
        folder: String::new(),
    }
}

fn request(dest: &Path, lots: Vec<LotJob>, normalize: Option<NormalizeSpec>) -> MergeRequest {
    let mut r = MergeRequest {
        lots,
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    };
    r.post.normalize = normalize;
    r
}

fn a4_fit() -> NormalizeSpec {
    NormalizeSpec { target: PageTarget::A4, mode: FitMode::Fit, keep_orientation: true }
}

fn run(r: &MergeRequest, m: &dyn PdfMerger) -> Vec<LotResult> {
    run_merge(r, m, &AtomicBool::new(false), &mut |_| {})
}

fn leftovers(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".part")).collect()
}

#[test]
fn the_steps_run_in_order_merge_index_bookmarks_metadata_normalize_encrypt() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[3, 2])], Some(a4_fit()));
    (r.extras.index_sheet, r.bookmarks, r.extras.metadata) = (true, true, true);
    r.post.encrypt = Some(serde_json::from_str(r#"{"user":"clave-e2e"}"#).unwrap());
    let spy = Spy { treated: 4, ..Spy::new() };
    let res = run(&r, &spy);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(spy.steps(), ["unir", "indice", "marcadores", "metadatos", "normalizar", "cifrar"], "normalizar va tras los marcadores para que sus destinos se muevan con la página");
    assert_eq!(res[0].normalized, 4);
    assert!(res[0].encrypted);
}

#[test]
fn without_the_option_the_engine_is_never_asked_to_normalize() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[3])], None);
    r.extras.index_sheet = true;
    let spy = Spy::new();
    let res = run(&r, &spy);
    assert_eq!(res[0].status, LotStatus::Sealed);
    assert_eq!(spy.steps(), ["unir", "indice"]);
    assert_eq!((res[0].normalized, spy.sheets.lock().unwrap().clone()), (0, vec![None]), "la hoja índice sigue siendo la A4 de siempre");
    assert!(res[0].warning.is_none());
}

#[test]
fn the_engine_receives_a_concrete_size_mode_and_orientation() {
    let t = tempfile::tempdir().unwrap();
    let spec = NormalizeSpec { target: PageTarget::Letter, mode: FitMode::Fill, keep_orientation: false };
    let spy = Spy::new();
    run(&request(t.path(), vec![job(1, &[2])], Some(spec)), &spy);
    let got = spy.specs.lock().unwrap()[0];
    assert_eq!((got.target, got.mode, got.keep_orientation), (PageTarget::Custom { w: 612.0, h: 792.0 }, FitMode::Fill, false));
}

#[test]
fn a_failure_fails_the_lot_cleanly_instead_of_sealing_it_unnormalized() {
    let t = tempfile::tempdir().unwrap();
    let spy = Spy { fail: true, ..Spy::new() };
    let res = run(&request(t.path(), vec![job(1, &[2]), job(2, &[3])], Some(a4_fit())), &spy);
    assert!(res.iter().all(|x| x.status == LotStatus::Failed && x.output.is_none() && x.normalized == 0), "{res:?}");
    let msg = res[0].error_msg.as_ref().expect("error con código");
    assert_eq!(msg.code, "engine.merge.normalizeFailed");
    assert!(msg.params["detail"].contains("página rota"), "{msg:?}");
    assert!(res[0].error.as_deref().unwrap().contains("normalizar"), "{:?}", res[0].error);
    assert!(std::fs::read_dir(t.path()).unwrap().next().is_none(), "ni el .part ni la carpeta quedan");
}

#[test]
fn best_effort_seals_without_normalizing_and_warns() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[2])], Some(a4_fit()));
    r.post.normalize_best_effort = true;
    r.extras.index_sheet = true;
    let spy = Spy { fail: true, ..Spy::new() };
    let res = run(&r, &spy);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].normalized, 0);
    assert_eq!(res[0].warning_msgs[0].code, "engine.merge.normalizeFailed");
    assert!(res[0].warning.as_deref().unwrap().contains("página rota"));
    assert_eq!(spy.sheets.lock().unwrap().clone(), vec![Some((595.28, 841.89))], "el índice ya se había hecho con el tamaño pedido");
}

#[test]
fn best_effort_also_covers_a_first_page_that_cannot_be_read() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[2])], Some(NormalizeSpec { target: PageTarget::First, ..a4_fit() }));
    r.post.normalize_best_effort = true;
    r.extras.index_sheet = true;
    let spy = Spy::new();
    let res = run(&r, &spy);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning_msgs[0].code, "engine.merge.normalizeFailed");
    assert_eq!((spy.steps(), spy.sheets.lock().unwrap().clone()), (vec!["unir", "indice"], vec![None]), "ni se intenta normalizar ni se cambia el índice");
}

#[test]
fn cancelling_while_normalizing_leaves_nothing_even_with_best_effort() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[2])], Some(a4_fit()));
    r.post.normalize_best_effort = true;
    let res = run(&r, &Spy { cancel_inside: true, ..Spy::new() });
    assert!(res.is_empty(), "{res:?}");
    assert!(std::fs::read_dir(t.path()).unwrap().next().is_none());
}

#[test]
fn the_index_sheet_takes_the_target_size_instead_of_a_fixed_a4() {
    for (target, want) in [(PageTarget::A4, (595.28, 841.89)), (PageTarget::Letter, (612.0, 792.0)), (PageTarget::Custom { w: 842.0, h: 595.0 }, (595.0, 842.0))] {
        let t = tempfile::tempdir().unwrap();
        let mut r = request(t.path(), vec![job(1, &[2])], Some(NormalizeSpec { target, ..a4_fit() }));
        r.extras.index_sheet = true;
        let spy = Spy::new();
        run(&r, &spy);
        assert_eq!(spy.sheets.lock().unwrap().clone(), vec![Some(want)], "{target:?}");
    }
}

#[test]
fn first_page_uses_the_size_of_the_first_page_of_the_lot_in_portrait() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[2, 2])], Some(NormalizeSpec { target: PageTarget::First, ..a4_fit() }));
    r.extras.index_sheet = true;
    let spy = Spy::new().with_first(842.0, 595.0);
    let res = run(&r, &spy);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(spy.specs.lock().unwrap()[0].target, PageTarget::Custom { w: 595.0, h: 842.0 }, "se toma en vertical y se gira por página");
    assert_eq!(spy.sheets.lock().unwrap().clone(), vec![Some((595.0, 842.0))]);
}

#[test]
fn first_page_is_fixed_once_per_lot_so_every_part_of_a_weight_recut_matches() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Some(NormalizeSpec { target: PageTarget::First, ..a4_fit() }));
    r.extras.rules.max_bytes = Some(2500);
    let spy = Spy { per_page: 100, ..Spy::new() }.with_first(612.0, 792.0);
    let res = run(&r, &spy);
    assert!(res.len() >= 2 && res.iter().all(|x| x.status == LotStatus::Sealed), "{res:?}");
    let specs = spy.specs.lock().unwrap();
    assert!(specs.len() >= 3, "cada intento (incluido el descartado) se normaliza: {}", specs.len());
    assert!(specs.iter().all(|s| s.target == PageTarget::Custom { w: 612.0, h: 792.0 }), "{specs:?}");
    assert_eq!(spy.reader.as_ref().unwrap().asked.load(Ordering::SeqCst), 1, "el tamaño se lee una sola vez por lote");
}

#[test]
fn first_page_without_a_second_engine_fails_the_lot_with_a_clear_message() {
    let t = tempfile::tempdir().unwrap();
    let r = request(t.path(), vec![job(1, &[2])], Some(NormalizeSpec { target: PageTarget::First, ..a4_fit() }));
    let res = run(&r, &Spy::new());
    assert_eq!(res[0].status, LotStatus::Failed);
    let detail = &res[0].error_msg.as_ref().unwrap().params["detail"];
    assert!(detail.contains("primera página"), "{detail}");
    assert!(leftovers(t.path()).is_empty());
}

#[test]
fn a_first_page_that_is_degenerate_is_rejected_not_written() {
    let t = tempfile::tempdir().unwrap();
    let r = request(t.path(), vec![job(1, &[2])], Some(NormalizeSpec { target: PageTarget::First, ..a4_fit() }));
    for size in [(0.0, 0.0), (f32::NAN, 100.0), (50_000.0, 100.0)] {
        let res = run(&r, &Spy::new().with_first(size.0, size.1));
        assert_eq!(res[0].status, LotStatus::Failed, "{size:?}");
    }
}
