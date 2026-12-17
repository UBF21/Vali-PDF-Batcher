//! Reintento verificable de lotes fallidos (P4) con qpdf real: un lote falla de verdad (archivo que desapareció tras el análisis y
//! archivo dañado), se arregla la causa y se reintenta SOLO ese lote con su identidad: mismo número, mismo nombre, sin tocar los demás.
//! Se salta sola si faltan los binarios.
mod common;

use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use vali_pdf_batcher_lib::engine::qpdf::QpdfMerger;
use vali_pdf_batcher_lib::engine::{MergeInput, PdfReader};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest, OriginalsMode};
use vali_pdf_batcher_lib::report::RetryInfo;

/// Entrada con el tamaño y la fecha que vio el análisis (así un archivo que desaparece se detecta como «ya no está»).
fn input(path: &Path, pages: u32) -> MergeInput {
    let meta = fs::metadata(path).unwrap();
    let modified = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    MergeInput { path: path.into(), password: None, pages, size: Some(meta.len()), modified: Some(modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

fn lot(n: u32, i: MergeInput) -> LotJob {
    LotJob { n, inputs: vec![i], first: format!("d{n}"), last: format!("d{n}"), folder: String::new() }
}

fn request(dest: &Path, lots: Vec<LotJob>) -> MergeRequest {
    MergeRequest {
        lots,
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_de_{total}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: true,
        run_id: Some("corrida-real".into()),
        post: Default::default(),
        extras: Default::default(),
    }
}

fn merge(e: &'static Engines, req: &MergeRequest) -> Vec<LotResult> {
    let reader: Arc<dyn PdfReader> = Arc::new(&e.reader);
    run_merge(req, &QpdfMerger::new(e.qpdf.clone()).with_reader(reader), &AtomicBool::new(false), &mut |_| {})
}

fn files(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect();
    v.sort();
    v
}

fn pages_of(e: &Engines, p: &Path) -> u32 {
    e.reader.inspect(p, None).unwrap().pages
}

#[test]
fn a_lot_whose_file_vanished_is_retried_alone_with_the_same_name_once_it_is_back() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let src: Vec<PathBuf> = (1..=3).map(|n| write_pdf(t.path(), &format!("d{n}.pdf"), n + 1)).collect();
    let out = t.path().join("out");
    let lots: Vec<LotJob> = src.iter().enumerate().map(|(i, p)| lot(i as u32 + 1, input(p, i as u32 + 2))).collect();
    let req = request(&out, lots);

    // El segundo documento desaparece (otro programa lo renombra) justo antes de unir: el lote 2 falla de verdad.
    let hidden = t.path().join("d2.oculto");
    fs::rename(&src[1], &hidden).unwrap();
    let res = merge(e, &req);
    let status: Vec<LotStatus> = res.iter().map(|r| r.status).collect();
    assert_eq!(status, [LotStatus::Sealed, LotStatus::Failed, LotStatus::Sealed], "{res:?}");
    assert_eq!(res[1].error_msg.as_ref().map(|m| m.code.as_str()), Some("engine.changed.gone"));
    assert_eq!(files(&out), ["Lote_001_de_3.pdf", "Lote_003_de_3.pdf"], "el fallo no deja .part ni archivo a medias");
    let (h1, h3) = (fs::read(out.join("Lote_001_de_3.pdf")).unwrap(), fs::read(out.join("Lote_003_de_3.pdf")).unwrap());

    // Se restaura el nombre y se reintenta SOLO el lote 2, con el plan original (3 lotes) y la petición guardada.
    fs::rename(&hidden, &src[1]).unwrap();
    let mut again = request(&out, vec![req.lots[1].clone()]);
    again.run_id = Some("reintento-1".into());
    again.extras.retry = Some(RetryInfo { of: "corrida-real".into(), attempt: 1, total_lots: 3, stamp: String::new() });
    let res = merge(e, &again);
    assert_eq!(res.len(), 1, "{res:?}");
    assert_eq!((res[0].n, res[0].status), (2, LotStatus::Sealed), "{res:?}");
    assert_eq!(res[0].file.as_deref(), Some("Lote_002_de_3.pdf"), "mismo nombre que habría tenido: ni renumera ni «(2)»");
    assert_eq!(files(&out), ["Lote_001_de_3.pdf", "Lote_002_de_3.pdf", "Lote_003_de_3.pdf"]);
    assert_eq!(pages_of(e, &out.join("Lote_002_de_3.pdf")), 3, "el lote 2 une las 3 páginas de d2.pdf");
    assert_eq!(fs::read(out.join("Lote_001_de_3.pdf")).unwrap(), h1, "el lote 1 no cambia");
    assert_eq!(fs::read(out.join("Lote_003_de_3.pdf")).unwrap(), h3, "el lote 3 no cambia");
}

#[test]
fn a_damaged_file_keeps_failing_with_its_cause_until_it_is_fixed() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let ok = write_pdf(t.path(), "ok.pdf", 2);
    let bad = t.path().join("malo.pdf");
    fs::write(&bad, b"%PDF-1.4\nesto no es un pdf valido").unwrap();
    let out = t.path().join("out");
    let req = request(&out, vec![lot(1, input(&ok, 2)), lot(2, input(&bad, 1))]);
    let res = merge(e, &req);
    assert_eq!((res[0].status, res[1].status), (LotStatus::Sealed, LotStatus::Failed), "{res:?}");
    assert!(res[1].error_msg.is_some() && res[1].file.is_none());

    // Reintento 1 con la causa sin arreglar: vuelve a fallar, con su causa, y no deja restos.
    let mut again = request(&out, vec![req.lots[1].clone()]);
    again.extras.retry = Some(RetryInfo { of: "corrida-real".into(), attempt: 1, total_lots: 2, stamp: String::new() });
    let res = merge(e, &again);
    assert_eq!((res[0].n, res[0].status), (2, LotStatus::Failed), "{res:?}");
    assert!(res[0].error_msg.is_some());
    assert_eq!(files(&out), ["Lote_001_de_2.pdf"], "sin restos");

    // Se arregla el archivo y el reintento 2 sella el lote con su nombre.
    fs::copy(write_pdf(t.path(), "arreglado.pdf", 4), &bad).unwrap();
    let mut third = request(&out, vec![lot(2, input(&bad, 4))]);
    third.extras.retry = Some(RetryInfo { of: "corrida-real".into(), attempt: 2, total_lots: 2, stamp: String::new() });
    let res = merge(e, &third);
    assert_eq!((res[0].n, res[0].status, res[0].file.as_deref()), (2, LotStatus::Sealed, Some("Lote_002_de_2.pdf")), "{res:?}");
    assert_eq!(pages_of(e, &out.join("Lote_002_de_2.pdf")), 4);
}
