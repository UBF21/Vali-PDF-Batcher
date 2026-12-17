//! Lote B con los motores reales (qpdf + PDFium): marcadores por documento y originales (dejar/copiar/mover).
//! Se salta sola si faltan los binarios. Los PDFs son sintéticos y válidos; los casos con facturas reales del
//! corpus están en la prueba de ventana (e2e/originales.e2e.mjs).
mod common;

use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use vali_pdf_batcher_lib::engine::{MergeInput, PdfReader};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest, OriginalsMode};
use vali_pdf_batcher_lib::originals::apply_originals;

fn input(path: &Path, pages: u32, password: Option<&str>) -> MergeInput {
    let m = fs::metadata(path).unwrap();
    let modified = m.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    MergeInput { path: path.into(), password: password.map(Into::into), pages, size: Some(m.len()), modified: Some(modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

fn lot(n: u32, inputs: Vec<MergeInput>) -> LotJob {
    LotJob { n, inputs, first: "a".into(), last: "z".into(), folder: String::new() }
}

fn request(dest: &Path, lots: Vec<LotJob>, bookmarks: bool, originals: OriginalsMode) -> MergeRequest {
    MergeRequest {
        lots,
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals,
        originals_dir: String::new(),
        bookmarks,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

fn merge(e: &Engines, req: &MergeRequest) -> Vec<LotResult> {
    run_merge(req, &e.merger(), &AtomicBool::new(false), &mut |_| {})
}

/// Marcadores de primer nivel según qpdf: (título, página desde 1).
fn qpdf_outline(e: &Engines, pdf: &Path) -> Vec<(String, u64)> {
    let (code, text) = run_qpdf(&e.qpdf, &["--json=2", "--json-key=outlines", &pdf.to_string_lossy()]);
    assert!(code == 0 || code == 3, "{text}");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v["outlines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| (o["title"].as_str().unwrap().to_string(), o["destpageposfrom1"].as_u64().unwrap()))
        .collect()
}

fn pdfium_outline(e: &Engines, pdf: &Path) -> Vec<(String, u64)> {
    e.reader.bookmarks(pdf).unwrap().into_iter().map(|(t, p)| (t, u64::from(p))).collect()
}

fn expected(items: &[(&str, u64)]) -> Vec<(String, u64)> {
    items.iter().map(|(t, p)| ((*t).to_string(), *p)).collect()
}

fn check_ok(e: &Engines, pdf: &Path) {
    let (code, text) = run_qpdf(&e.qpdf, &["--check", &pdf.to_string_lossy()]);
    assert!(code == 0 || code == 3, "qpdf --check: {text}");
}

#[test]
fn one_bookmark_per_document_at_its_first_page_verified_by_qpdf_and_pdfium() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "factura 001.pdf", 2);
    let b = write_pdf(t.path(), "Ñandú ü.pdf", 3);
    let c = write_pdf(t.path(), "c.PDF", 1);
    let req = request(&t.path().join("out"), vec![lot(1, vec![input(&a, 2, None), input(&b, 3, None), input(&c, 1, None)])], true, OriginalsMode::Keep);
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None);
    let out = PathBuf::from(res[0].output.clone().unwrap());
    let want = expected(&[("factura 001", 1), ("Ñandú ü", 3), ("c", 6)]);
    assert_eq!(qpdf_outline(e, &out), want, "según qpdf");
    assert_eq!(pdfium_outline(e, &out), want, "según PDFium");
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 6, "las páginas no cambian");
    check_ok(e, &out);
    assert!(!fs::read_dir(t.path().join("out")).unwrap().flatten().any(|f| f.file_name().to_string_lossy().contains("marcadores")), "sin restos");
}

#[test]
fn without_the_option_the_lot_has_no_outline() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let req = request(&t.path().join("out"), vec![lot(1, vec![input(&a, 2, None)])], false, OriginalsMode::Keep);
    let res = merge(e, &req);
    assert!(qpdf_outline(e, &PathBuf::from(res[0].output.clone().unwrap())).is_empty());
}

#[test]
fn source_outlines_are_kept_nested_under_the_document_bookmark() {
    // Antes (lote B) qpdf --pages los descartaba (spec D5 / spike G2); desde el lote B2 se leen de cada origen y se
    // anidan bajo el marcador del documento. El detalle del anidado está en tests/lote_b2_real.rs.
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("a", 3).with_outline());
    let b = write_pdf(t.path(), "b.pdf", 1);
    let req = request(&t.path().join("out"), vec![lot(1, vec![input(&a, 3, None), input(&b, 1, None)])], true, OriginalsMode::Keep);
    let res = merge(e, &req);
    let out = PathBuf::from(res[0].output.clone().unwrap());
    assert_eq!(res[0].warning, None, "{res:?}");
    assert_eq!(qpdf_outline(e, &out), expected(&[("a", 1), ("b", 4)]), "el primer nivel sigue siendo un marcador por documento");
    let (_, text) = run_qpdf(&e.qpdf, &["--json=2", "--json-key=outlines", &out.to_string_lossy()]);
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    let kids: Vec<String> = v["outlines"][0]["kids"].as_array().unwrap().iter().map(|k| k["title"].as_str().unwrap().to_string()).collect();
    assert_eq!(kids, ["a marcador 1", "a marcador 2", "a marcador 3"]);
}

#[test]
fn encrypted_sources_give_an_unencrypted_lot_with_its_bookmarks() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_pdf(t.path(), "plano.pdf", 2);
    let locked = t.path().join("protegido.pdf");
    encrypt(&e.qpdf, &plain, &locked, "clave-e2e", "clave-e2e", Enc::Aes256);
    let b = write_pdf(t.path(), "b.pdf", 1);
    let req = request(&t.path().join("out"), vec![lot(1, vec![input(&locked, 2, Some("clave-e2e")), input(&b, 1, None)])], true, OriginalsMode::Keep);
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    assert_eq!(pdfium_outline(e, &out), expected(&[("protegido", 1), ("b", 3)]));
    assert!(run_qpdf(&e.qpdf, &["--show-encryption", &out.to_string_lossy()]).1.contains("not encrypted"));
}

#[test]
fn a_lot_with_many_documents_gets_all_its_bookmarks() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let docs: Vec<PathBuf> = (1..=150).map(|i| write_pdf(t.path(), &format!("doc{i:03}.pdf"), 1)).collect();
    let req = request(&t.path().join("out"), vec![lot(1, docs.iter().map(|d| input(d, 1, None)).collect())], true, OriginalsMode::Keep);
    let res = merge(e, &req);
    let out = PathBuf::from(res[0].output.clone().unwrap());
    let got = pdfium_outline(e, &out);
    assert_eq!(got.len(), 150);
    assert_eq!(got[0], ("doc001".to_string(), 1));
    assert_eq!(got[149], ("doc150".to_string(), 150));
    assert_eq!(qpdf_outline(e, &out), got);
}

#[test]
/// Desde P8 la ruta de salida nunca pasa de 240 caracteres (un destino más largo falla en Agrupar con `destTooLong`): se prueba cerca del tope.
fn bookmarks_work_when_the_output_path_is_over_200_characters() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let b = write_pdf(t.path(), "b.pdf", 2);
    let mut dest = t.path().to_path_buf();
    while dest.as_os_str().len() < 200 {
        dest.push("carpeta_de_salida_con_nombre_largo");
    }
    let req = request(&dest, vec![lot(1, vec![input(&a, 1, None), input(&b, 2, None)])], true, OriginalsMode::Keep);
    // Con la ruta larga el motor trabaja por una carpeta temporal; el destino se crea con prefijo \\?\.
    fs::create_dir_all(vali_pdf_batcher_lib::originals::long(&dest)).unwrap();
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = vali_pdf_batcher_lib::originals::long(Path::new(res[0].output.as_deref().unwrap()));
    // Se lee desde una copia corta: qpdf/PDFium no abren rutas largas.
    let short = t.path().join("copia.pdf");
    fs::copy(&out, &short).unwrap();
    assert_eq!(qpdf_outline(e, &short), expected(&[("a", 1), ("b", 2)]));
}

// ------------------------------------------------------------------------------------ originales

fn sha(p: &Path) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(fs::read(p).unwrap()).iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn move_and_copy_with_the_real_engine_only_touch_sealed_lots_and_keep_identical_bytes() {
    let e = require_engines!();
    for mode in [OriginalsMode::Copy, OriginalsMode::Move] {
        let t = tempfile::tempdir().unwrap();
        let inp = t.path().join("in");
        fs::create_dir_all(&inp).unwrap();
        let a = write_pdf(&inp, "a.pdf", 2);
        let b = write_pdf(&inp, "b.pdf", 1);
        // Un PDF roto: su lote falla y sus originales no se tocan.
        let bad = inp.join("roto.pdf");
        fs::write(&bad, b"%PDF-1.4 esto no es un pdf").unwrap();
        let also = write_pdf(&inp, "tambien-del-lote-roto.pdf", 1);
        let hashes: Vec<(PathBuf, String)> = [&a, &b, &bad, &also].iter().map(|p| ((*p).clone(), sha(p))).collect();
        let req = request(
            &t.path().join("out"),
            vec![lot(1, vec![input(&a, 2, None), input(&b, 1, None)]), lot(2, vec![input(&bad, 1, None), input(&also, 1, None)])],
            false,
            mode,
        );
        let mut res = merge(e, &req);
        assert_eq!((res[0].status, res[1].status), (LotStatus::Sealed, LotStatus::Failed), "{res:?}");
        let dir = apply_originals(&req, &mut res).expect("se actuó sobre el lote sellado");
        assert_eq!(dir, t.path().join("out").join("Procesados"));
        for (p, h) in &hashes[..2] {
            let copy = dir.join(p.file_name().unwrap());
            assert_eq!(&sha(&copy), h, "{mode:?}: la copia es idéntica");
            assert_eq!(p.exists(), mode == OriginalsMode::Copy, "{mode:?}: original en origen");
        }
        for (p, h) in &hashes[2..] {
            assert!(p.exists() && &sha(p) == h, "{mode:?}: un lote fallido no toca sus originales");
            assert!(!dir.join(p.file_name().unwrap()).exists());
        }
        assert!(res[1].docs.iter().all(|d| d.original.is_none()));
        assert!(res[0].docs.iter().all(|d| d.original.as_ref().is_some_and(|o| o.error.is_none() && o.target.is_some())));
        // El lote sellado sigue siendo válido.
        let out = PathBuf::from(res[0].output.clone().unwrap());
        assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 3);
    }
}
