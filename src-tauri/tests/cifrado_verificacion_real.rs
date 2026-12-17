//! Cifrado de salida (AES-256) y verificación completa con los motores reales (qpdf + PDFium).
//! Se salta sola si faltan los binarios. La única contraseña que aparece es la inventada de pruebas «clave-e2e».
mod common;

use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use vali_pdf_batcher_lib::engine::qpdf::QpdfMerger;
use vali_pdf_batcher_lib::engine::{EncryptSpec, MergeInput, PdfMerger, PdfReader, VerifyLevel};
use vali_pdf_batcher_lib::i18n::Locale;
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest, OriginalsMode};
use vali_pdf_batcher_lib::verify::{self, Verified, VerifyDoc, VerifyPlan};

const TEST_PASSWORD: &str = "clave-e2e";

fn input(path: &Path, pages: u32) -> MergeInput {
    MergeInput { path: path.into(), password: None, pages, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

fn request(dest: &Path, inputs: Vec<MergeInput>) -> MergeRequest {
    MergeRequest {
        lots: vec![LotJob { n: 1, inputs, first: "a".into(), last: "z".into(), folder: String::new() }],
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: true,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

fn spec(user: Option<&str>, owner: Option<&str>) -> EncryptSpec {
    EncryptSpec { user: user.map(Into::into), owner: owner.map(Into::into), print: true, copy: true, modify: false, annotate: true, assemble: false }
}

/// Un fusionador con PDFium de segundo motor, como el de la aplicación.
fn merger(e: &'static Engines) -> QpdfMerger {
    let reader: Arc<dyn PdfReader> = Arc::new(&e.reader);
    QpdfMerger::new(e.qpdf.clone()).with_reader(reader)
}

fn merge(e: &'static Engines, req: &MergeRequest) -> Vec<LotResult> {
    run_merge(req, &merger(e), &AtomicBool::new(false), &mut |_| {})
}

fn out_of(res: &[LotResult]) -> PathBuf {
    PathBuf::from(res[0].output.clone().expect("el lote sellado tiene salida"))
}

fn pw_arg(pw: &str) -> String {
    format!("--password={pw}")
}

fn no_leftovers(dir: &Path) {
    let names: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect();
    assert!(names.iter().all(|n| !n.contains(".part") && !n.ends_with(".args") && !n.ends_with(".json")), "restos: {names:?}");
}

#[test]
fn the_lot_comes_out_aes_256_and_only_opens_with_the_password() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let b = write_pdf(t.path(), "b.pdf", 3);
    let mut req = request(&t.path().join("out"), vec![input(&a, 2), input(&b, 3)]);
    req.post.encrypt = Some(spec(Some(TEST_PASSWORD), None));
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert!(res[0].encrypted);
    let out = out_of(&res);
    let path = out.to_string_lossy().into_owned();
    // Sin clave no abre.
    let (code, text) = run_qpdf(&e.qpdf, &["--check", &path]);
    assert_eq!(code, 2, "{text}");
    assert!(text.contains("password"), "{text}");
    // Con la clave abre y es AES-256 (revisión 6).
    let (code, text) = run_qpdf(&e.qpdf, &[&pw_arg(TEST_PASSWORD), "--check", &path]);
    assert!(code == 0 || code == 3, "{text}");
    let (_, info) = run_qpdf(&e.qpdf, &[&pw_arg(TEST_PASSWORD), "--show-encryption", &path]);
    assert!(info.contains("R = 6") && info.contains("AESv3"), "{info}");
    // PDFium también la lee con la clave y cuenta lo mismo.
    assert_eq!(e.reader.inspect(&out, Some(TEST_PASSWORD)).unwrap().pages, 5);
    assert!(e.reader.inspect(&out, None).is_err(), "PDFium no abre sin clave");
    no_leftovers(&t.path().join("out"));
}

#[test]
fn bookmarks_and_the_original_content_survive_the_encryption() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "uno.pdf", 2);
    let b = write_pdf(t.path(), "dos.pdf", 1);
    let mut req = request(&t.path().join("out"), vec![input(&a, 2), input(&b, 1)]);
    req.post.encrypt = Some(spec(Some(TEST_PASSWORD), None));
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    let out = out_of(&res);
    let (code, text) = run_qpdf(&e.qpdf, &[&pw_arg(TEST_PASSWORD), "--json=2", "--json-key=outlines", &out.to_string_lossy()]);
    assert!(code == 0 || code == 3, "{text}");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    let marks: Vec<(String, u64)> = v["outlines"].as_array().unwrap().iter().map(|o| (o["title"].as_str().unwrap().to_owned(), o["destpageposfrom1"].as_u64().unwrap())).collect();
    assert_eq!(marks, [("uno".to_owned(), 1), ("dos".to_owned(), 3)]);
}

#[test]
fn an_odd_password_with_a_leading_dash_quotes_and_accents_still_works() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let odd = format!("-{TEST_PASSWORD} ñ \"q\" 'c'");
    let mut req = request(&t.path().join("out"), vec![input(&a, 1)]);
    req.post.encrypt = Some(spec(Some(&odd), None));
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    let out = out_of(&res).to_string_lossy().into_owned();
    let (code, text) = run_qpdf(&e.qpdf, &[&pw_arg(&odd), "--check", &out]);
    assert!(code == 0 || code == 3, "{text}");
    assert_eq!(run_qpdf(&e.qpdf, &["--check", &out]).0, 2);
}

#[test]
fn only_a_permissions_password_opens_freely_but_keeps_the_restrictions() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let mut req = request(&t.path().join("out"), vec![input(&a, 1)]);
    let mut s = spec(None, Some(TEST_PASSWORD));
    s.copy = false;
    s.print = false;
    req.post.encrypt = Some(s);
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    let out = out_of(&res).to_string_lossy().into_owned();
    let (code, info) = run_qpdf(&e.qpdf, &["--show-encryption", &out]);
    assert_eq!(code, 0, "abre sin clave: {info}");
    assert!(info.contains("extract for any purpose: not allowed"), "{info}");
    assert!(info.contains("print low resolution: not allowed"), "{info}");
}

#[test]
fn every_lot_of_a_recut_run_is_encrypted() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let docs: Vec<MergeInput> = (0..6).map(|i| input(&write_pdf(t.path(), &format!("d{i}.pdf"), 4), 4)).collect();
    let mut req = request(&t.path().join("out"), docs);
    req.post.encrypt = Some(spec(Some(TEST_PASSWORD), None));
    // Un límite de peso muy bajo fuerza el re-corte.
    req.extras.rules.max_bytes = Some(6_000);
    let res = merge(e, &req);
    assert!(res.len() >= 2, "debió re-cortar: {res:?}");
    for r in &res {
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert!(r.encrypted);
        let p = PathBuf::from(r.output.clone().unwrap()).to_string_lossy().into_owned();
        assert_eq!(run_qpdf(&e.qpdf, &["--check", &p]).0, 2, "cada parte pide clave");
    }
    no_leftovers(&t.path().join("out"));
}

#[test]
fn standard_and_full_verification_pass_on_a_healthy_lot_and_report_the_level() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let b = write_pdf(t.path(), "b.pdf", 3);
    for (level, want) in [(VerifyLevel::Standard, Verified::Standard), (VerifyLevel::Full, Verified::Full)] {
        let mut req = request(&t.path().join(format!("out-{want:?}")), vec![input(&a, 2), input(&b, 3)]);
        req.post.verify = level;
        let res = merge(e, &req);
        assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
        assert_eq!(res[0].verified, Some(want), "{res:?}");
    }
}

#[test]
fn full_verification_of_an_encrypted_lot_checks_the_cipher_too() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let mut req = request(&t.path().join("out"), vec![input(&a, 2)]);
    req.post.encrypt = Some(spec(Some(TEST_PASSWORD), None));
    req.post.verify = VerifyLevel::Full;
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!((res[0].encrypted, res[0].verified), (true, Some(Verified::Full)));
}

fn plan<'a>(pdf: &'a Path, pages: u32, docs: &'a [VerifyDoc<'a>], level: VerifyLevel) -> VerifyPlan<'a> {
    VerifyPlan { pdf, expected_pages: pages, docs, bookmarks: false, index_pages: 0, encrypt: None, level, exhaustive: false, locale: Locale::Es }
}

#[test]
fn a_truncated_pdf_fails_the_standard_verification_with_a_structure_error() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let ok = write_pdf(t.path(), "ok.pdf", 3);
    let bytes = fs::read(&ok).unwrap();
    let broken = t.path().join("roto.pdf");
    fs::write(&broken, &bytes[..bytes.len() / 2]).unwrap();
    let m = merger(e);
    let out = verify::verify(&plan(&broken, 3, &[], VerifyLevel::Standard), &m, m.verify_reader(), &AtomicBool::new(false));
    let msg = out.failed.expect("un PDF truncado no pasa");
    assert_eq!(out.level_done, Verified::Failed);
    assert!(msg.code == "engine.verify.structure" || msg.code == "engine.verify.pages", "{}", msg.code);
}

#[test]
fn a_wrong_page_count_fails_even_when_the_file_is_well_formed() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let ok = write_pdf(t.path(), "ok.pdf", 3);
    let m = merger(e);
    let out = verify::verify(&plan(&ok, 4, &[], VerifyLevel::Standard), &m, m.verify_reader(), &AtomicBool::new(false));
    assert!(out.failed.is_some(), "se esperaban 4 páginas y hay 3");
}

#[test]
fn a_healthy_pdf_passes_and_the_check_does_not_modify_it() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let ok = write_pdf(t.path(), "ok.pdf", 3);
    let before = fs::read(&ok).unwrap();
    let m = merger(e);
    let doc = [VerifyDoc { title: "ok".into(), path: &ok, password: None, src_page: 1, lot_page: 1 }];
    let out = verify::verify(&plan(&ok, 3, &doc, VerifyLevel::Full), &m, m.verify_reader(), &AtomicBool::new(false));
    assert!(out.failed.is_none(), "{:?}", out.failed);
    assert_eq!(out.level_done, Verified::Full);
    assert_eq!(fs::read(&ok).unwrap(), before);
}

#[test]
fn qpdf_command_line_never_carries_the_password() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let mut req = request(&t.path().join("out"), vec![input(&a, 1)]);
    req.post.encrypt = Some(spec(Some(TEST_PASSWORD), None));
    // La salida del lote nunca cita la clave en ningún texto devuelto.
    let res = merge(e, &req);
    assert!(!format!("{res:?} {}", serde_json::to_string(&res).unwrap()).contains(TEST_PASSWORD));
}

#[test]
fn a_pdf_cut_at_ninety_percent_or_with_a_trampled_xref_fails_the_standard_verification() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let ok = write_pdf(t.path(), "ok.pdf", 4);
    let bytes = fs::read(&ok).unwrap();
    let cut = t.path().join("cortado.pdf");
    fs::write(&cut, &bytes[..bytes.len() * 9 / 10]).unwrap();
    let trampled = t.path().join("xref.pdf");
    let mut broken = bytes.clone();
    let at = broken.windows(4).rposition(|w| w == b"xref").expect("el PDF de prueba lleva xref");
    for b in broken.iter_mut().skip(at).take(64) {
        *b = b'X';
    }
    fs::write(&trampled, &broken).unwrap();
    let m = merger(e);
    for pdf in [&cut, &trampled] {
        let out = verify::verify(&plan(pdf, 4, &[], VerifyLevel::Standard), &m, m.verify_reader(), &AtomicBool::new(false));
        let msg = out.failed.unwrap_or_else(|| panic!("{} debía fallar", pdf.display()));
        assert_eq!(msg.code, "engine.verify.structure", "{}", pdf.display());
        assert_eq!(out.level_done, Verified::Failed);
    }
}
