//! Lote B2 con los motores reales (qpdf + PDFium): marcadores de origen anidados (spec §8.3), metadatos del lote
//! (spec §5.7) y reportes automáticos (spec §8.1) sobre uniones de verdad. Se salta sola si faltan los binarios.
mod common;

use common::*;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use vali_pdf_batcher_lib::engine::{Bookmark, MergeInput, PdfMerger};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest, OriginalsMode};

fn input(path: &Path, pages: u32, password: Option<&str>) -> MergeInput {
    let m = fs::metadata(path).unwrap();
    let modified = m.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    MergeInput { path: path.into(), password: password.map(Into::into), pages, size: Some(m.len()), modified: Some(modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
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

fn merge(e: &Engines, req: &MergeRequest) -> Vec<LotResult> {
    run_merge(req, &e.merger(), &AtomicBool::new(false), &mut |_| {})
}

type Tree2 = (String, u64);
type Tree1 = (String, u64, Vec<Tree2>);
/// Árbol de marcadores según qpdf: (título, página desde 1, hijos de primer y segundo nivel).
fn outline_tree(e: &Engines, pdf: &Path) -> Vec<(String, u64, Vec<Tree1>)> {
    fn kids(o: &Value) -> Vec<Value> {
        o["kids"].as_array().cloned().unwrap_or_default()
    }
    let (code, text) = run_qpdf(&e.qpdf, &["--json=2", "--json-key=outlines", &pdf.to_string_lossy()]);
    assert!(code == 0 || code == 3, "{text}");
    let v: Value = serde_json::from_str(&text).unwrap();
    let t = |o: &Value| (o["title"].as_str().unwrap().to_string(), o["destpageposfrom1"].as_u64().unwrap_or(0));
    v["outlines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|top| {
            let (title, page) = t(top);
            let second = kids(top)
                .iter()
                .map(|k| {
                    let (kt, kp) = t(k);
                    (kt, kp, kids(k).iter().map(t).collect::<Vec<_>>())
                })
                .collect();
            (title, page, second)
        })
        .collect()
}

fn read_json(e: &Engines, pdf: &Path, keys: &[&str]) -> Value {
    let mut args = vec!["--json=2"];
    args.extend(keys);
    let p = pdf.to_string_lossy().into_owned();
    args.push(&p);
    let (code, text) = run_qpdf(&e.qpdf, &args);
    assert!(code == 0 || code == 3, "{text}");
    serde_json::from_str(&text).unwrap()
}

/// Diccionario Info del PDF según qpdf (cadenas Unicode sin el prefijo `u:`).
fn info(e: &Engines, pdf: &Path) -> std::collections::BTreeMap<String, String> {
    let tr = read_json(e, pdf, &["--json-key=qpdf", "--json-object=trailer"]);
    let Some(r) = tr["qpdf"][1]["trailer"]["value"]["/Info"].as_str() else { return Default::default() };
    let n = r.split(' ').next().unwrap().to_string();
    let obj = read_json(e, pdf, &["--json-key=qpdf", &format!("--json-object={n}")]);
    obj["qpdf"][1][format!("obj:{r}")]["value"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.trim_start_matches('/').to_string(), vali_pdf_batcher_lib::engine::qpdf::pdf_text(v.as_str().unwrap()).unwrap()))
        .collect()
}

fn check_ok(e: &Engines, pdf: &Path) {
    let (code, text) = run_qpdf(&e.qpdf, &["--check", &pdf.to_string_lossy()]);
    assert!(code == 0 || code == 3, "qpdf --check: {text}");
}

// ------------------------------------------------------------------------- marcadores de origen anidados

#[test]
fn the_outline_each_source_already_had_is_nested_under_its_document_bookmark() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("A", 3).with_nested_outline());
    let b = write_pdf(t.path(), "b.pdf", 1);
    let c = write_spec(t.path(), "c.pdf", &Spec::new("C", 2).with_outline());
    let req = request(&t.path().join("out"), vec![input(&a, 3, None), input(&b, 1, None), input(&c, 2, None)]);
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    let tree = outline_tree(e, &out);
    let titles: Vec<(&str, u64)> = tree.iter().map(|(t, p, _)| (t.as_str(), *p)).collect();
    assert_eq!(titles, vec![("a", 1), ("b", 4), ("c", 5)], "un marcador por documento, en su primera página del lote");
    // a: sus tres marcadores originales, cada uno con su hijo, en las páginas 1 a 3 del lote.
    let a_kids: Vec<(&str, u64, usize)> = tree[0].2.iter().map(|(t, p, k)| (t.as_str(), *p, k.len())).collect();
    assert_eq!(a_kids, vec![("A marcador 1", 1, 1), ("A marcador 2", 2, 1), ("A marcador 3", 3, 1)]);
    assert_eq!(tree[0].2[1].2, vec![("A hijo 2".to_string(), 2)], "el nivel más profundo también se conserva");
    assert!(tree[1].2.is_empty(), "b no traía marcadores");
    // c empieza en la página 5 del lote: sus marcadores originales 1 y 2 pasan a ser 5 y 6.
    let c_kids: Vec<(&str, u64)> = tree[2].2.iter().map(|(t, p, _)| (t.as_str(), *p)).collect();
    assert_eq!(c_kids, vec![("C marcador 1", 5), ("C marcador 2", 6)]);
    assert_eq!(read_json(e, &out, &["--json-key=pages"])["pages"].as_array().unwrap().len(), 6);
    check_ok(e, &out);
    // La vista del destino original (/XYZ) se conserva.
    let (_, dump) = run_qpdf(&e.qpdf, &["--json=2", "--json-key=outlines", &out.to_string_lossy()]);
    assert!(dump.contains("/XYZ"), "se conserva el tipo de destino original: {dump}");
}

#[test]
fn nested_outlines_of_an_encrypted_source_are_read_with_its_password_and_the_lot_stays_unencrypted() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_spec(t.path(), "plano.pdf", &Spec::new("P", 2).with_outline());
    let locked = t.path().join("protegido.pdf");
    encrypt(&e.qpdf, &plain, &locked, "clave-e2e", "clave-e2e", Enc::Aes256);
    let b = write_pdf(t.path(), "b.pdf", 1);
    let req = request(&t.path().join("out"), vec![input(&b, 1, None), input(&locked, 2, Some("clave-e2e"))]);
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    let tree = outline_tree(e, &out);
    assert_eq!(tree.iter().map(|t| (t.0.as_str(), t.1)).collect::<Vec<_>>(), vec![("b", 1), ("protegido", 2)]);
    assert_eq!(tree[1].2.iter().map(|k| (k.0.as_str(), k.1)).collect::<Vec<_>>(), vec![("P marcador 1", 2), ("P marcador 2", 3)]);
    assert!(run_qpdf(&e.qpdf, &["--show-encryption", &out.to_string_lossy()]).1.contains("not encrypted"));
}

#[test]
fn source_outlines_do_not_leak_a_password_into_the_command_line_or_the_error() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_spec(t.path(), "plano.pdf", &Spec::new("P", 1).with_outline());
    let locked = t.path().join("protegido.pdf");
    encrypt(&e.qpdf, &plain, &locked, "clave-e2e", "clave-e2e", Enc::Aes256);
    // Con una contraseña equivocada el error no la cita.
    let m = e.merger();
    let err = m.source_outline(&input(&locked, 1, Some("equivocada-xyz"))).unwrap_err().to_string();
    assert!(!err.contains("equivocada-xyz"), "{err}");
    // Con la correcta devuelve su marcador, en la página del propio documento.
    let ok = m.source_outline(&input(&locked, 1, Some("clave-e2e"))).unwrap();
    assert_eq!(ok.iter().map(|b| (b.title.as_str(), b.page)).collect::<Vec<_>>(), vec![("P marcador 1", 1)]);
    // Un documento sin marcadores da una lista vacía, no un error.
    let plain2 = write_pdf(t.path(), "sin.pdf", 2);
    assert_eq!(m.source_outline(&input(&plain2, 2, None)).unwrap(), Vec::<Bookmark>::new());
}

#[test]
fn nested_outlines_work_with_a_source_path_longer_than_260_characters() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let mut dir = t.path().to_path_buf();
    while dir.as_os_str().len() < 270 {
        dir.push("carpeta_de_entrada_con_nombre_largo");
    }
    fs::create_dir_all(vali_pdf_batcher_lib::originals::long(&dir)).unwrap();
    let long = vali_pdf_batcher_lib::originals::long(&dir.join("larga.pdf"));
    fs::write(&long, build_pdf(&Spec::new("L", 2).with_outline())).unwrap();
    let src = dir.join("larga.pdf");
    let m = e.merger();
    let got = m
        .source_outline(&MergeInput { path: src, password: None, pages: 2, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() })
        .expect("una ruta larga se lee por una copia temporal");
    assert_eq!(got.iter().map(|b| (b.title.as_str(), b.page)).collect::<Vec<_>>(), vec![("L marcador 1", 1), ("L marcador 2", 2)]);
}

#[test]
fn a_big_lot_keeps_every_nested_outline() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let docs: Vec<PathBuf> = (1..=40).map(|i| write_spec(t.path(), &format!("d{i:02}.pdf"), &Spec::new(&format!("D{i}"), 2).with_outline())).collect();
    let req = request(&t.path().join("out"), docs.iter().map(|d| input(d, 2, None)).collect());
    let res = merge(e, &req);
    assert_eq!(res[0].warning, None, "{res:?}");
    let tree = outline_tree(e, &PathBuf::from(res[0].output.clone().unwrap()));
    assert_eq!(tree.len(), 40);
    assert!(tree.iter().all(|t| t.2.len() == 2));
    assert_eq!(tree[39].2[1], ("D40 marcador 2".to_string(), 80, vec![]));
}

// ------------------------------------------------------------------------- metadatos del lote

#[test]
fn the_lot_metadata_holds_the_final_name_and_the_date_and_nothing_else_changes() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let b = write_pdf(t.path(), "b.pdf", 1);
    let mut req = request(&t.path().join("out"), vec![input(&a, 2, None), input(&b, 1, None)]);
    req.extras.metadata = true;
    // Ya hay un archivo con ese nombre: el lote se renombra y los metadatos llevan el nombre definitivo.
    fs::create_dir_all(t.path().join("out")).unwrap();
    fs::write(t.path().join("out").join("Lote_001.pdf"), b"viejo").unwrap();
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    assert!(out.ends_with("Lote_001 (2).pdf"));
    let meta = info(e, &out);
    assert_eq!(meta.get("ValiLote").map(String::as_str), Some("Lote_001 (2)"));
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    assert_eq!(meta.get("ValiFecha"), Some(&today));
    assert_eq!(meta.len(), 2, "solo las claves propias: {meta:?}");
    // Las páginas y los marcadores por documento siguen igual.
    assert_eq!(read_json(e, &out, &["--json-key=pages"])["pages"].as_array().unwrap().len(), 3);
    assert_eq!(outline_tree(e, &out).iter().map(|t| (t.0.as_str(), t.1)).collect::<Vec<_>>(), vec![("a", 1), ("b", 3)]);
    check_ok(e, &out);
    assert!(!fs::read_dir(t.path().join("out")).unwrap().flatten().any(|f| f.file_name().to_string_lossy().contains("metadatos")), "sin restos");
}

#[test]
fn without_the_option_the_lot_has_no_info_dictionary_entries() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let res = merge(e, &request(&t.path().join("out"), vec![input(&a, 1, None)]));
    assert!(info(e, &PathBuf::from(res[0].output.clone().unwrap())).is_empty());
}

#[test]
fn writing_metadata_twice_keeps_the_earlier_keys_and_unicode_values_survive() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let out = t.path().join("lote.pdf");
    let (code, text) = run_qpdf(&e.qpdf, &["--empty", "--pages", &a.to_string_lossy(), "1-z", "--", &out.to_string_lossy()]);
    assert!(code == 0 || code == 3, "{text}");
    let m = e.merger();
    m.set_metadata(&out, &[("ValiLote".into(), "Lote ñandú «1»".into())]).unwrap();
    m.set_metadata(&out, &[("ValiFecha".into(), "2026-12-10".into()), ("ValiLote".into(), "Lote 2".into())]).unwrap();
    let meta = info(e, &out);
    assert_eq!(meta.get("ValiLote").map(String::as_str), Some("Lote 2"));
    assert_eq!(meta.get("ValiFecha").map(String::as_str), Some("2026-12-10"));
    check_ok(e, &out);
    // Un PDF que ya trae un /Info (p. ej. con /Title) lo conserva.
    let titled = t.path().join("titulo.pdf");
    let upd = t.path().join("titulo.json");
    let (_, objs) = (0, qpdf_objects(&e.qpdf, &out));
    let info_ref = read_json(e, &out, &["--json-key=qpdf", "--json-object=trailer"])["qpdf"][1]["trailer"]["value"]["/Info"].as_str().unwrap().to_string();
    let mut dict = objs[&obj_key(&info_ref)]["value"].clone();
    dict["/Title"] = "u:Título original".into();
    fs::write(&upd, serde_json::to_vec(&serde_json::json!({"version": 2, "qpdf": [{"jsonversion": 2}, {format!("obj:{info_ref}"): {"value": dict}}]})).unwrap()).unwrap();
    let (code, text) = run_qpdf(&e.qpdf, &[&out.to_string_lossy(), &format!("--update-from-json={}", upd.display()), &titled.to_string_lossy()]);
    assert!(code == 0 || code == 3, "{text}");
    m.set_metadata(&titled, &[("ValiLote".into(), "Otro".into())]).unwrap();
    let meta = info(e, &titled);
    assert_eq!(meta.get("Title").map(String::as_str), Some("Título original"), "{meta:?}");
    assert_eq!(meta.get("ValiLote").map(String::as_str), Some("Otro"));
}

#[test]
fn metadata_and_nested_bookmarks_together_and_a_metadata_failure_only_warns() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("A", 2).with_outline());
    let mut req = request(&t.path().join("out"), vec![input(&a, 2, None)]);
    req.extras.metadata = true;
    let res = merge(e, &req);
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    assert_eq!(outline_tree(e, &out)[0].2.len(), 2);
    assert!(info(e, &out).contains_key("ValiLote"));

    // set_metadata sobre un archivo que no es un PDF falla con un error claro y no deja restos.
    let not_pdf = t.path().join("no.pdf");
    fs::write(&not_pdf, b"no soy un pdf").unwrap();
    let err = e.merger().set_metadata(&not_pdf, &[("ValiLote".into(), "x".into())]).unwrap_err();
    assert!(!err.to_string().is_empty());
    assert_eq!(fs::read(&not_pdf).unwrap(), b"no soy un pdf", "el archivo queda como estaba");
    assert!(!fs::read_dir(t.path()).unwrap().flatten().any(|f| f.file_name().to_string_lossy().contains("metadatos")));
}

#[test]
/// Desde P8 la ruta de salida nunca pasa de 240 caracteres (un destino más largo falla en Agrupar con `destTooLong`): se prueba cerca del tope.
fn metadata_works_when_the_output_path_is_over_200_characters() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let mut dest = t.path().to_path_buf();
    while dest.as_os_str().len() < 200 {
        dest.push("carpeta_de_salida_con_nombre_largo");
    }
    fs::create_dir_all(vali_pdf_batcher_lib::originals::long(&dest)).unwrap();
    let mut req = request(&dest, vec![input(&a, 1, None)]);
    req.extras.metadata = true;
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let short = t.path().join("copia.pdf");
    fs::copy(vali_pdf_batcher_lib::originals::long(Path::new(res[0].output.as_deref().unwrap())), &short).unwrap();
    assert!(info(e, &short).contains_key("ValiLote"));
}

// ------------------------------------------------------------------------- hoja índice

/// Texto crudo del flujo de contenido de la página `n` (desde 1), tal como lo escribe el generador del índice.
fn page_stream(e: &Engines, pdf: &Path, n: usize) -> Vec<u8> {
    let pages = read_json(e, pdf, &["--json-key=pages"]);
    let contents = pages["pages"][n - 1]["contents"][0].as_str().expect("la página tiene contenido").to_string();
    let num = contents.split(' ').next().unwrap().to_string();
    let out = std::process::Command::new(&e.qpdf)
        .args([format!("--show-object={num}"), "--filtered-stream-data".to_string(), pdf.to_string_lossy().into_owned()])
        .output()
        .unwrap();
    out.stdout
}

fn has(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

#[test]
fn the_index_sheet_becomes_page_one_and_bookmarks_metadata_and_nesting_all_count_it() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("A", 2).with_outline());
    let b = write_pdf(t.path(), "Factura (copia) ñ.pdf", 3);
    let mut req = request(&t.path().join("out"), vec![input(&a, 2, None), input(&b, 3, None)]);
    req.extras.index_sheet = true;
    req.extras.metadata = true;
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    // 1 de índice + 2 + 3 = 6 páginas reales; el nombre del archivo sigue hablando de las 5 de contenido.
    assert_eq!(read_json(e, &out, &["--json-key=pages"])["pages"].as_array().unwrap().len(), 6);
    assert_eq!((res[0].pages, res[0].index_pages), (6, 1));
    assert!(out.ends_with("Lote_001.pdf"));
    let first = page_stream(e, &out, 1);
    assert!(has(&first, b"(Lote_001)"), "el título es el nombre del lote");
    assert!(has(&first, b"(a)") && has(&first, b"(2)"), "a empieza en la página 2");
    assert!(has(&first, &[br"(Factura \(copia\) ".as_slice(), b"\xF1)".as_slice()].concat()) && has(&first, b"(4)"), "los paréntesis se escapan, la ñ va en WinAnsi y b empieza en la 4");
    // El resto del PDF es el contenido: la página 2 es la primera de a.
    assert!(has(&page_stream(e, &out, 2), b"(A p1)"));
    assert!(has(&page_stream(e, &out, 4), b"p1)"), "la primera página de b");
    // Marcadores por documento y sus anidados, desplazados por la hoja.
    let tree = outline_tree(e, &out);
    assert_eq!(tree.iter().map(|t| (t.0.as_str(), t.1)).collect::<Vec<_>>(), vec![("a", 2), ("Factura (copia) ñ", 4)]);
    assert_eq!(tree[0].2.iter().map(|k| (k.0.as_str(), k.1)).collect::<Vec<_>>(), vec![("A marcador 1", 2), ("A marcador 2", 3)]);
    assert!(info(e, &out).contains_key("ValiLote"));
    // Los rangos del resultado coinciden con lo real.
    assert_eq!(res[0].docs.iter().map(|d| (d.start_page, d.end_page)).collect::<Vec<_>>(), vec![(2, 3), (4, 6)]);
    check_ok(e, &out);
    use vali_pdf_batcher_lib::engine::PdfReader;
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 6, "PDFium también lo abre con 6 páginas");
}

#[test]
fn a_big_lot_gets_a_multi_page_index_and_documents_start_after_it() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let docs: Vec<PathBuf> = (1..=90).map(|i| write_pdf(t.path(), &format!("doc{i:03}.pdf"), 1)).collect();
    let mut req = request(&t.path().join("out"), docs.iter().map(|d| input(d, 1, None)).collect());
    req.extras.index_sheet = true;
    let res = merge(e, &req);
    assert_eq!(res[0].warning, None, "{res:?}");
    let out = PathBuf::from(res[0].output.clone().unwrap());
    assert_eq!((res[0].pages, res[0].index_pages), (93, 3));
    assert_eq!(read_json(e, &out, &["--json-key=pages"])["pages"].as_array().unwrap().len(), 93);
    assert!(has(&page_stream(e, &out, 1), b"(doc001)") && has(&page_stream(e, &out, 2), b"(doc041)") && has(&page_stream(e, &out, 3), b"(doc090)"));
    assert!(has(&page_stream(e, &out, 3), b"(continuaci"));
    let tree = outline_tree(e, &out);
    assert_eq!((tree[0].1, tree[89].1), (4, 93));
    assert!(has(&page_stream(e, &out, 4), b"(doc001.pdf p1)"), "el primer documento empieza en la página 4");
    check_ok(e, &out);
}

#[test]
fn the_index_sheet_works_with_an_encrypted_source_and_an_output_path_over_200_characters() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_pdf(t.path(), "plano.pdf", 2);
    let locked = t.path().join("protegido.pdf");
    encrypt(&e.qpdf, &plain, &locked, "clave-e2e", "clave-e2e", Enc::Aes256);
    let mut dest = t.path().to_path_buf();
    while dest.as_os_str().len() < 200 {
        dest.push("carpeta_de_salida_con_nombre_largo");
    }
    fs::create_dir_all(vali_pdf_batcher_lib::originals::long(&dest)).unwrap();
    let mut req = request(&dest, vec![input(&locked, 2, Some("clave-e2e"))]);
    req.extras.index_sheet = true;
    let res = merge(e, &req);
    assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
    assert_eq!(res[0].warning, None, "{res:?}");
    let short = t.path().join("copia.pdf");
    fs::copy(vali_pdf_batcher_lib::originals::long(Path::new(res[0].output.as_deref().unwrap())), &short).unwrap();
    assert_eq!(read_json(e, &short, &["--json-key=pages"])["pages"].as_array().unwrap().len(), 3);
    assert!(has(&page_stream(e, &short, 1), b"(protegido)"));
    assert!(run_qpdf(&e.qpdf, &["--show-encryption", &short.to_string_lossy()]).1.contains("not encrypted"));
}
