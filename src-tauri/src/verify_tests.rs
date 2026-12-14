use super::*;
use crate::engine::{Detail, EncryptSpec, Inspected, PageInfo, Rendered};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::Mutex;

/// Motor de pruebas configurable: cada comprobación pasa, falla o «no está disponible», y cuenta cuántas veces se llamó.
struct Engine {
    structure: Result<Vec<String>, EngineError>,
    targets: Result<Vec<u32>, EngineError>,
    encrypted: Result<(), EngineError>,
    calls: AtomicUsize,
    passwords: Mutex<Vec<Option<String>>>,
}

impl Engine {
    fn ok() -> Self {
        Self { structure: Ok(Vec::new()), targets: Ok(vec![1, 3]), encrypted: Ok(()), calls: AtomicUsize::new(0), passwords: Mutex::new(Vec::new()) }
    }
}

fn unsupported() -> EngineError {
    EngineError::Io(Detail::new("verifyUnsupported"))
}

impl PdfMerger for Engine {
    fn merge(&self, _: &[crate::engine::MergeInput], _: &Path) -> Result<u32, EngineError> {
        unreachable!("la verificación no une nada")
    }
    fn check_structure(&self, _: &Path, pw: Option<&str>) -> Result<Vec<String>, EngineError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.passwords.lock().unwrap().push(pw.map(str::to_owned));
        self.structure.clone()
    }
    fn outline_targets(&self, _: &Path, _: Option<&str>) -> Result<Vec<u32>, EngineError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.targets.clone()
    }
    fn verify_encrypted(&self, _: &Path, _: &EncryptSpec, _: u32) -> Result<(), EngineError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.encrypted.clone()
    }
}

/// Lector de pruebas: páginas que dice tener, páginas que no se dibujan y el texto de cada (archivo, página).
struct Reader {
    pages: Result<u32, EngineError>,
    /// Número de página que no se dibuja (0 = ninguna).
    broken: u32,
    cannot_open: bool,
    texts: HashMap<(String, u32), String>,
    rendered: Mutex<Vec<Vec<u32>>>,
    passwords: Mutex<Vec<Option<String>>>,
}

impl Reader {
    fn with_pages(n: u32) -> Self {
        Self { pages: Ok(n), broken: 0, cannot_open: false, texts: HashMap::new(), rendered: Mutex::new(Vec::new()), passwords: Mutex::new(Vec::new()) }
    }
    fn all_rendered(&self) -> Vec<u32> {
        self.rendered.lock().unwrap().iter().flatten().copied().collect()
    }
}

impl PdfReader for Reader {
    fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
        unreachable!()
    }
    fn page_info(&self, _: &Path, pw: Option<&str>) -> Result<PageInfo, EngineError> {
        self.passwords.lock().unwrap().push(pw.map(str::to_owned));
        self.pages.clone().map(|pages| PageInfo { pages, width_pt: 595.0, height_pt: 842.0, version: None })
    }
    fn render_pages_check(&self, _: &Path, pw: Option<&str>, pages: &[u32], _: u32) -> Result<(), (u32, EngineError)> {
        self.passwords.lock().unwrap().push(pw.map(str::to_owned));
        if self.cannot_open {
            return Err((0, EngineError::Corrupt("no abre".into())));
        }
        self.rendered.lock().unwrap().push(pages.to_vec());
        match pages.iter().find(|p| **p == self.broken) {
            Some(p) => Err((*p, EngineError::Corrupt("imagen dañada".into()))),
            None => Ok(()),
        }
    }
    fn page_text(&self, path: &Path, _: Option<&str>, page: u32, _: usize) -> Result<String, EngineError> {
        self.texts.get(&(path.to_string_lossy().into_owned(), page)).cloned().ok_or_else(|| EngineError::Io(Detail::new("readerNoText")))
    }
    fn render_first_page(&self, _: &Path, _: Option<&str>, _: u32) -> Result<Rendered, EngineError> {
        unreachable!()
    }
}

fn doc(title: &str, path: &'static str, lot_page: u32) -> VerifyDoc<'static> {
    VerifyDoc { title: title.to_owned(), path: Path::new(path), password: None, src_page: 1, lot_page }
}

fn plan<'a>(level: VerifyLevel, pages: u32, docs: &'a [VerifyDoc<'a>]) -> VerifyPlan<'a> {
    VerifyPlan { pdf: Path::new("lote.pdf.part"), expected_pages: pages, docs, bookmarks: false, index_pages: 0, encrypt: None, level, exhaustive: false, locale: Locale::Es }
}

fn run(p: &VerifyPlan, e: &Engine, r: Option<&Reader>) -> VerifyOutcome {
    verify(p, e, r.map(|r| r as &dyn PdfReader), &AtomicBool::new(false))
}

fn failure(o: &VerifyOutcome) -> Option<&str> {
    o.failed.as_ref().map(|m| m.code.as_str())
}

#[test]
fn fast_does_nothing_at_all() {
    let (e, r) = (Engine::ok(), Reader::with_pages(3));
    let o = run(&plan(VerifyLevel::Fast, 3, &[]), &e, Some(&r));
    assert_eq!((o.level_done, o.failed.is_none(), o.notes.len()), (Verified::Fast, true, 0));
    assert_eq!(e.calls.load(Ordering::SeqCst), 0, "ninguna llamada a qpdf");
    assert!(r.rendered.lock().unwrap().is_empty() && r.passwords.lock().unwrap().is_empty(), "ninguna llamada a PDFium");
}

#[test]
fn standard_passes_a_healthy_lot_and_draws_only_the_first_and_last_page() {
    let (e, r) = (Engine::ok(), Reader::with_pages(10));
    let o = run(&plan(VerifyLevel::Standard, 10, &[]), &e, Some(&r));
    assert_eq!((o.level_done, failure(&o), o.notes.len()), (Verified::Standard, None, 0));
    assert_eq!(r.all_rendered(), vec![1, 10]);
}

#[test]
fn a_one_page_lot_draws_its_only_page_once() {
    let (e, r) = (Engine::ok(), Reader::with_pages(1));
    run(&plan(VerifyLevel::Standard, 1, &[]), &e, Some(&r));
    assert_eq!(r.all_rendered(), vec![1]);
}

#[test]
fn a_damaged_structure_fails_the_lot_with_the_detail() {
    let mut e = Engine::ok();
    e.structure = Err(EngineError::Corrupt("xref dañada".into()));
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &e, Some(&Reader::with_pages(3)));
    assert_eq!((o.level_done, failure(&o)), (Verified::Failed, Some("engine.verify.structure")));
    assert!(o.failed.unwrap().params["detail"].contains("xref dañada"));
}

#[test]
fn structure_warnings_are_notes_not_failures() {
    let mut e = Engine::ok();
    e.structure = Ok(vec!["WARNING: algo menor".into(), "WARNING: otro".into()]);
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &e, Some(&Reader::with_pages(3)));
    assert_eq!((o.level_done, failure(&o)), (Verified::Standard, None));
    assert_eq!((o.notes[0].code.as_str(), o.notes[0].params["count"].as_str()), ("engine.verify.checkWarnings", "2"));
}

#[test]
fn pdfium_counting_other_pages_fails_even_if_qpdf_agrees_with_the_plan() {
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &Engine::ok(), Some(&Reader::with_pages(2)));
    assert_eq!(failure(&o), Some("engine.verify.pages"));
    let p = o.failed.unwrap().params;
    assert_eq!((p["got"].as_str(), p["expected"].as_str()), ("2", "3"));
}

#[test]
fn pdfium_unable_to_open_what_qpdf_opens_is_partial_not_a_failure() {
    let mut r = Reader::with_pages(3);
    r.pages = Err(EngineError::Corrupt("estricto".into()));
    r.cannot_open = true;
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &Engine::ok(), Some(&r));
    assert_eq!((o.level_done, failure(&o)), (Verified::Partial, None));
    assert_eq!(o.notes.iter().filter(|n| n.code == "engine.verify.partial").count(), 1, "el aviso no se repite");
}

#[test]
fn without_pdfium_the_result_is_partial_with_a_note() {
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &Engine::ok(), None);
    assert_eq!((o.level_done, failure(&o)), (Verified::Partial, None));
    assert_eq!(o.notes[0].params["what"], "PDFium");
}

#[test]
fn an_engine_that_cannot_check_structure_makes_it_partial() {
    let mut e = Engine::ok();
    e.structure = Err(unsupported());
    let o = run(&plan(VerifyLevel::Standard, 3, &[]), &e, Some(&Reader::with_pages(3)));
    assert_eq!((o.level_done, failure(&o)), (Verified::Partial, None));
}

#[test]
fn bookmarks_pointing_beyond_the_last_page_fail() {
    let mut e = Engine::ok();
    e.targets = Ok(vec![1, 99]);
    let docs = [doc("a", "a.pdf", 1), doc("b", "b.pdf", 2)];
    let mut p = plan(VerifyLevel::Standard, 3, &docs);
    p.bookmarks = true;
    assert_eq!(failure(&run(&p, &e, Some(&Reader::with_pages(3)))), Some("engine.verify.bookmarks"));
}

#[test]
fn fewer_bookmarks_than_documents_fail_but_more_are_fine_nested_ones_included() {
    let docs = [doc("a", "a.pdf", 1), doc("b", "b.pdf", 2)];
    let mut p = plan(VerifyLevel::Standard, 3, &docs);
    p.bookmarks = true;
    let mut e = Engine::ok();
    e.targets = Ok(vec![1]);
    let o = run(&p, &e, Some(&Reader::with_pages(3)));
    assert_eq!(failure(&o), Some("engine.verify.bookmarkCount"));
    e.targets = Ok(vec![1, 1, 2, 0, 3]);
    assert_eq!(run(&p, &e, Some(&Reader::with_pages(3))).level_done, Verified::Standard);
}

#[test]
fn bookmarks_are_not_read_when_none_were_written() {
    let e = Engine::ok();
    run(&plan(VerifyLevel::Standard, 3, &[]), &e, Some(&Reader::with_pages(3)));
    assert_eq!(e.calls.load(Ordering::SeqCst), 1, "solo `check`, sin pedir los marcadores");
}

#[test]
fn a_page_that_cannot_be_drawn_fails_naming_it() {
    let mut r = Reader::with_pages(10);
    r.broken = 10;
    let o = run(&plan(VerifyLevel::Standard, 10, &[]), &Engine::ok(), Some(&r));
    assert_eq!(failure(&o), Some("engine.verify.render"));
    assert_eq!(o.failed.unwrap().params["page"], "10");
}

#[test]
fn full_draws_every_page_and_standard_does_not() {
    let r = Reader::with_pages(60);
    let o = run(&plan(VerifyLevel::Full, 60, &[]), &Engine::ok(), Some(&r));
    assert_eq!((o.level_done, failure(&o)), (Verified::Full, None));
    let drawn = r.all_rendered();
    assert!((1..=60).all(|p| drawn.contains(&p)));
    assert!(r.rendered.lock().unwrap().iter().all(|c| c.len() <= CHUNK), "se dibuja por tandas");
}

#[test]
fn full_finds_a_broken_page_in_the_middle() {
    let mut r = Reader::with_pages(60);
    r.broken = 37;
    let o = run(&plan(VerifyLevel::Full, 60, &[]), &Engine::ok(), Some(&r));
    assert_eq!(failure(&o), Some("engine.verify.render"));
    assert_eq!(o.failed.unwrap().params["page"], "37");
}

#[test]
fn huge_lots_are_sampled_unless_exhaustive() {
    let (pages, sampled) = pages_to_render(5000, false);
    assert!(sampled);
    assert_eq!((pages[0], *pages.last().unwrap(), pages.len()), (1, 5000, 501));
    assert!(pages.contains(&10) && pages.contains(&4990) && !pages.contains(&11));
    let (all, sampled) = pages_to_render(5000, true);
    assert_eq!((all.len(), sampled), (5000, false));
    assert_eq!(pages_to_render(2000, false).0.len(), 2000);
}

#[test]
fn a_sampled_verification_says_so() {
    let r = Reader::with_pages(2500);
    let o = run(&plan(VerifyLevel::Full, 2500, &[]), &Engine::ok(), Some(&r));
    let n = o.notes.iter().find(|n| n.code == "engine.verify.sampled").expect("avisa del muestreo");
    assert_eq!(n.params["pages"], "251");
    let mut exhaustive = plan(VerifyLevel::Full, 2500, &[]);
    exhaustive.exhaustive = true;
    assert!(run(&exhaustive, &Engine::ok(), Some(&Reader::with_pages(2500))).notes.is_empty());
}

#[test]
fn running_out_of_time_seals_with_a_note_and_is_partial() {
    let r = Reader::with_pages(500);
    let base = Instant::now();
    let tick = AtomicUsize::new(0);
    // Cada consulta al reloj avanza 30 s: el plazo de 120 s vence a mitad del dibujo.
    let clock = move || base + Duration::from_secs(30 * tick.fetch_add(1, Ordering::SeqCst) as u64);
    let p = plan(VerifyLevel::Full, 500, &[]);
    let o = verify_at(&p, &Engine::ok(), Some(&r), &AtomicBool::new(false), &clock, BUDGET);
    assert_eq!((o.level_done, failure(&o), o.cancelled), (Verified::Partial, None, false));
    assert!(o.notes.iter().any(|n| n.code == "engine.verify.timeout"));
}

#[test]
fn cancelling_stops_the_verification_without_a_verdict() {
    let r = Reader::with_pages(500);
    let cancel = AtomicBool::new(true);
    let o = verify(&plan(VerifyLevel::Full, 500, &[]), &Engine::ok(), Some(&r), &cancel);
    assert!(o.cancelled && o.failed.is_none());
    assert!(r.all_rendered().is_empty());
}

#[test]
fn a_text_that_differs_is_a_note_never_a_failure() {
    let docs = [doc("a", "a.pdf", 1)];
    let mut r = Reader::with_pages(2);
    r.texts.insert(("a.pdf".into(), 1), "Factura 0001 Cliente Pérez Total 120".into());
    r.texts.insert(("lote.pdf.part".into(), 1), "Otra cosa totalmente distinta aquí".into());
    let o = run(&plan(VerifyLevel::Full, 2, &docs), &Engine::ok(), Some(&r));
    assert_eq!((o.level_done, failure(&o)), (Verified::Full, None));
    assert_eq!(o.notes.iter().filter(|n| n.code == "engine.verify.text").count(), 1);
    assert_eq!(o.notes[0].params["name"], "a");
}

#[test]
fn the_same_text_with_other_spacing_matches_and_a_scan_without_text_is_skipped() {
    let docs = [doc("a", "a.pdf", 1), doc("b", "b.pdf", 2)];
    let mut r = Reader::with_pages(2);
    r.texts.insert(("a.pdf".into(), 1), "Factura 0001  Cliente".into());
    r.texts.insert(("lote.pdf.part".into(), 1), "factura0001 cliente".into());
    r.texts.insert(("b.pdf".into(), 1), "   ".into());
    r.texts.insert(("lote.pdf.part".into(), 2), "texto cualquiera".into());
    assert!(run(&plan(VerifyLevel::Full, 2, &docs), &Engine::ok(), Some(&r)).notes.is_empty());
}

#[test]
fn text_similarity_is_about_letters_not_spaces_or_punctuation() {
    assert_eq!(text_similarity("A b-c", "abc"), 1.0);
    assert_eq!(text_similarity("", ""), 1.0);
    assert!(text_similarity("abcdefghij", "abcdefgxyz") >= 0.7 - f64::EPSILON && text_similarity("abcdefghij", "abcdefgxyz") < 0.8);
}

#[test]
fn the_index_sheet_must_list_every_document() {
    let docs = [doc("Factura-Alfa", "a.pdf", 2), doc("Factura-Beta", "b.pdf", 3)];
    let mut p = plan(VerifyLevel::Full, 3, &docs);
    p.index_pages = 1;
    let mut r = Reader::with_pages(3);
    r.texts.insert(("lote.pdf.part".into(), 1), "Índice Lote 1 Factura-Alfa 2 Factura-Beta 3".into());
    assert_eq!(run(&p, &Engine::ok(), Some(&r)).level_done, Verified::Full);
    r.texts.insert(("lote.pdf.part".into(), 1), "Índice Lote 1 Factura-Alfa 2".into());
    assert_eq!(failure(&run(&p, &Engine::ok(), Some(&r))), Some("engine.verify.index"));
}

#[test]
fn an_index_with_the_wrong_number_of_pages_fails() {
    let docs = [doc("a1234", "a.pdf", 2)];
    let mut p = plan(VerifyLevel::Full, 3, &docs);
    p.index_pages = 2;
    let r = Reader::with_pages(3);
    assert_eq!(failure(&run(&p, &Engine::ok(), Some(&r))), Some("engine.verify.index"));
}

#[test]
fn an_encrypted_lot_is_read_with_the_open_key_and_checked_again_in_full() {
    let spec: EncryptSpec = serde_json::from_str(r#"{"user":"clave-e2e","print":true}"#).unwrap();
    let (e, r) = (Engine::ok(), Reader::with_pages(3));
    let mut p = plan(VerifyLevel::Full, 3, &[]);
    p.encrypt = Some(&spec);
    assert_eq!(run(&p, &e, Some(&r)).level_done, Verified::Full);
    assert!(e.passwords.lock().unwrap().iter().all(|pw| pw.as_deref() == Some("clave-e2e")));
    assert!(r.passwords.lock().unwrap().iter().all(|pw| pw.as_deref() == Some("clave-e2e")));
    assert_eq!(e.calls.load(Ordering::SeqCst), 2, "check + verify_encrypted");
    let mut bad = Engine::ok();
    bad.encrypted = Err(EngineError::Corrupt("abre sin clave".into()));
    let o = run(&p, &bad, Some(&Reader::with_pages(3)));
    assert_eq!(failure(&o), Some("engine.verify.encrypted"));
    assert!(!format!("{o:?}").contains("clave-e2e"));
}

#[test]
fn standard_does_not_repeat_the_encryption_check() {
    let spec: EncryptSpec = serde_json::from_str(r#"{"owner":"clave-e2e"}"#).unwrap();
    let e = Engine::ok();
    let mut p = plan(VerifyLevel::Standard, 3, &[]);
    p.encrypt = Some(&spec);
    run(&p, &e, Some(&Reader::with_pages(3)));
    assert_eq!(e.calls.load(Ordering::SeqCst), 1);
    assert!(e.passwords.lock().unwrap().iter().all(Option::is_none), "solo clave de permisos: se abre sin clave");
}

#[test]
fn report_keys_are_stable() {
    let keys: Vec<_> = [Verified::Fast, Verified::Standard, Verified::Full, Verified::Partial, Verified::Failed].map(Verified::report_key).to_vec();
    assert_eq!(keys, ["rapida", "estandar", "completa", "parcial", "fallo"]);
    assert_eq!(serde_json::to_string(&Verified::Standard).unwrap(), r#""standard""#);
}

#[test]
fn verifying_never_touches_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let f: PathBuf = dir.path().join("x.pdf");
    std::fs::write(&f, b"%PDF-1.7 intacto").unwrap();
    let docs = [];
    let mut p = plan(VerifyLevel::Full, 3, &docs);
    p.pdf = &f;
    run(&p, &Engine::ok(), Some(&Reader::with_pages(3)));
    assert_eq!(std::fs::read(&f).unwrap(), b"%PDF-1.7 intacto");
}
