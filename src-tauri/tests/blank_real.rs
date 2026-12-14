//! Páginas en blanco (spec C) con PDFium y qpdf reales: la detección sobre PDFs sintéticos con páginas vacías, con un enlace invisible
//! y con una sola línea de texto, sobre las facturas reales del corpus (no deben dar falsos positivos) y la unión con rangos.
//! Se salta sola si faltan los binarios.
mod common;

use common::*;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::time::Instant;
use vali_pdf_batcher_lib::blank::{self, BlankKind, Sensitivity};
use vali_pdf_batcher_lib::engine::{EngineError, MergeInput, PdfMerger, PdfReader};

const PW: &str = "clave-e2e";

fn corpus() -> Vec<PathBuf> {
    let dir = std::env::var("VALI_CORPUS").map(PathBuf::from).unwrap_or_else(|_| manifest().join("..").join("..").join("facturacion-varios-migracion"));
    if !dir.is_dir() {
        return Vec::new();
    }
    vali_pdf_batcher_lib::scan::expand_paths(&[dir.to_string_lossy().into_owned()]).into_iter().map(PathBuf::from).collect()
}

fn detect(e: &Engines, path: &std::path::Path, pw: Option<&str>, sens: Sensitivity) -> Result<blank::BlankResult, EngineError> {
    blank::detect(&e.reader, path, pw, sens, &mut |_, _| {}, &AtomicBool::new(false))
}

fn sample() -> Spec {
    // 8 páginas: la 2 y la 5 vacías, la 4 vacía con un enlace invisible, la 7 con una sola línea pequeña.
    Spec::new("escaneado", 8).with_blank(&[2, 5]).with_blank_link(&[4]).with_faint(&[7])
}

#[test]
fn empty_pages_are_blank_a_link_only_page_is_kept_and_normal_pages_are_not_reported() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let pdf = write_spec(dir.path(), "escaneado.pdf", &sample());
    let measured = e.reader.page_blankness(&pdf, None, 1, 8).unwrap();
    assert_eq!(measured.len(), 8);
    // Sin objetos ni anotaciones: certeza, y ni siquiera se dibuja.
    for p in [2usize, 5] {
        let m = &measured[p - 1];
        assert_eq!((m.page as usize, m.object_count, m.annots, m.gray_ink), (p, 0, 0, None), "página {p}");
    }
    // Sin objetos pero con un enlace: se dibuja y no tiene tinta.
    let linked = &measured[3];
    assert_eq!((linked.object_count, linked.annots, linked.has_vector), (0, 1, false));
    assert!(linked.gray_ink.is_some_and(|t| t == 0.0), "{:?}", linked.gray_ink);
    // Una línea de texto: tiene objeto de texto visible y tinta medible.
    let faint = &measured[6];
    assert!(faint.object_count >= 1 && faint.has_vector && faint.gray_ink.is_some_and(|t| t > 0.0), "{faint:?}");

    let r = detect(e, &pdf, None, Sensitivity::Normal).unwrap();
    assert_eq!(r.scanned, 8);
    let kinds: Vec<(u32, BlankKind)> = r.pages.iter().map(|p| (p.page, p.kind)).collect();
    assert!(kinds.contains(&(2, BlankKind::Blank)) && kinds.contains(&(5, BlankKind::Blank)), "{kinds:?}");
    assert!(kinds.contains(&(4, BlankKind::AlmostAnnots)), "una página con anotación se conserva: {kinds:?}");
    assert!(!kinds.iter().any(|(p, k)| *p == 7 && *k == BlankKind::Blank), "la línea de texto nunca es «en blanco»: {kinds:?}");
    for p in [1u32, 3, 6, 8] {
        assert!(!kinds.iter().any(|(q, _)| *q == p), "la página {p} tiene contenido y no se reporta: {kinds:?}");
    }
}

#[test]
fn every_sensitivity_keeps_the_annotated_and_the_text_pages() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let pdf = write_spec(dir.path(), "escaneado.pdf", &sample());
    for sens in [Sensitivity::Strict, Sensitivity::Normal, Sensitivity::Loose] {
        let r = detect(e, &pdf, None, sens).unwrap();
        let blank: Vec<u32> = r.pages.iter().filter(|p| p.kind == BlankKind::Blank).map(|p| p.page).collect();
        assert_eq!(blank, vec![2, 5], "{sens:?}");
    }
}

#[test]
fn omitting_the_detected_pages_gives_a_pdf_with_two_pages_less_and_the_right_ones() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let pdf = write_spec(dir.path(), "escaneado.pdf", &sample());
    let omit = [2u32, 5];
    let mut input = MergeInput::plain(&pdf, None, 8);
    input.ranges = blank::keep_ranges(1, 8, &omit);
    let out = dir.path().join("unido.pdf");
    let written = e.merger().merge(&[input], &out).unwrap();
    assert_eq!(written, 6);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 6);
    let (code, npages) = run_qpdf(&e.qpdf, &["--show-npages", out.to_str().unwrap()]);
    assert_eq!((code, npages.trim()), (0, "6"));
    let (_, text) = run_qpdf(&e.qpdf, &["--qdf", "--object-streams=disable", out.to_str().unwrap(), "-"]);
    assert!(text.contains("escaneado p1") && text.contains("escaneado p3") && text.contains("escaneado p8"));
    assert!(!text.contains("escaneado p2)") && !text.contains("escaneado p5)"), "las páginas 2 y 5 no deben aparecer");
}

#[test]
fn a_page_is_rendered_at_the_requested_width_and_page_zero_or_beyond_fails_cleanly() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let pdf = write_spec(dir.path(), "escaneado.pdf", &sample());
    let r = blank::render_page(&e.reader, &pdf, None, 3, 300).unwrap();
    assert_eq!(r.width, 300);
    assert!(r.png.starts_with(&[0x89, b'P', b'N', b'G']));
    assert!(blank::render_page(&e.reader, &pdf, None, 9, 300).is_err());
    assert!(blank::render_page(&e.reader, &pdf, None, 0, 300).is_err());
    // El ancho se acota al rango de las miniaturas.
    assert_eq!(blank::render_page(&e.reader, &pdf, None, 3, 10).unwrap().width, vali_pdf_batcher_lib::thumbs::MIN_WIDTH);
}

#[test]
fn an_encrypted_pdf_is_measured_only_with_its_password() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let plain = write_spec(dir.path(), "claro.pdf", &sample());
    let locked = dir.path().join("cifrado.pdf");
    encrypt(&e.qpdf, &plain, &locked, PW, PW, Enc::Aes256);
    assert!(matches!(detect(e, &locked, None, Sensitivity::Normal), Err(EngineError::NeedsPassword | EngineError::WrongPassword)));
    assert!(matches!(detect(e, &locked, Some("mala"), Sensitivity::Normal), Err(EngineError::NeedsPassword | EngineError::WrongPassword)));
    let r = detect(e, &locked, Some(PW), Sensitivity::Normal).unwrap();
    assert_eq!(r.pages.iter().filter(|p| p.kind == BlankKind::Blank).map(|p| p.page).collect::<Vec<_>>(), vec![2, 5]);
    assert!(blank::render_page(&e.reader, &locked, Some(PW), 1, 200).is_ok());
}

#[test]
fn a_damaged_pdf_gives_an_error_in_its_result_and_does_not_stop_the_rest() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let good = write_spec(dir.path(), "bueno.pdf", &sample());
    let bad = dir.path().join("roto.pdf");
    std::fs::write(&bad, b"no es un pdf").unwrap();
    let paths = vec![bad.to_string_lossy().into_owned(), good.to_string_lossy().into_owned()];
    let out = blank::detect_many(&e.reader, &paths, &Default::default(), Sensitivity::Normal, &mut |_, _| {}, &AtomicBool::new(false));
    assert_eq!(out.len(), 2);
    assert!(out[0].error.is_some() && out[0].pages.is_empty());
    assert!(out[1].error.is_none() && out[1].pages.len() >= 3);
}

#[test]
fn a_hundred_documents_of_ten_pages_are_measured_in_reasonable_time() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let paths: Vec<String> = (0..100)
        .map(|i| write_spec(dir.path(), &format!("d{i:03}.pdf"), &Spec::new("doc", 10).with_blank(&[3, 8]).with_faint(&[9])).to_string_lossy().into_owned())
        .collect();
    let started = Instant::now();
    let mut last = (0, 0);
    let out = blank::detect_many(&e.reader, &paths, &Default::default(), Sensitivity::Normal, &mut |d, t| last = (d, t), &AtomicBool::new(false));
    let took = started.elapsed();
    assert_eq!(out.len(), 100);
    assert_eq!(last, (100, 100));
    assert!(out.iter().all(|r| r.error.is_none() && r.scanned == 10));
    assert!(out.iter().all(|r| r.pages.iter().filter(|p| p.kind == BlankKind::Blank).count() == 2));
    eprintln!("100 documentos × 10 páginas: {took:?}");
    assert!(took.as_secs() < 40, "tardó {took:?}");
}

#[test]
fn real_invoices_never_get_a_false_blank_page() {
    let e = require_engines!();
    let docs = corpus();
    if docs.is_empty() {
        eprintln!("saltada: no hay corpus de facturas reales (VALI_CORPUS)");
        return;
    }
    let mut scanned = 0;
    for p in &docs {
        let r = match detect(e, p, None, Sensitivity::Normal) {
            Ok(r) => r,
            Err(EngineError::NeedsPassword | EngineError::WrongPassword | EngineError::Corrupt(_)) => continue,
            Err(err) => panic!("{}: {err}", p.display()),
        };
        scanned += r.scanned;
        let falses: Vec<_> = r.pages.iter().filter(|b| b.kind == BlankKind::Blank).collect();
        assert!(falses.is_empty(), "{} tiene páginas con contenido marcadas en blanco: {falses:?}", p.display());
        if !r.pages.is_empty() {
            eprintln!("{}: avisos «casi en blanco» (se conservan): {:?}", p.display(), r.pages);
        }
    }
    eprintln!("{} facturas, {scanned} páginas medidas sin falsos positivos", docs.len());
}
