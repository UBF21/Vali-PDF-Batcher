//! Spike del motor (criterios G1–G3) con PDFs sintéticos y los binarios reales.
//! Se salta sola si faltan los binarios. Resultados registrados en docs/spike-motor-pdf.md.
mod common;

use common::*;
use std::fs;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::engine::qpdf::QpdfMerger;
use vali_pdf_batcher_lib::engine::{EngineError, MergeInput, PdfMerger, PdfReader};
use vali_pdf_batcher_lib::models::DocStatus;

fn input(path: &std::path::Path, pages: u32) -> MergeInput {
    MergeInput { path: path.into(), password: None, pages, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

// ----------------------------------------------------------------------------------- G1

#[test]
fn g1_internal_links_survive_and_point_to_the_right_page() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    // a: enlace de su pág. 1 a su pág. 3 (última). b va después, así que en la unión la pág. 3 de a
    // sigue siendo la 3.ª página del resultado.
    let a = write_spec(t.path(), "a.pdf", &Spec::new("a", 3).with_link());
    let b = write_spec(t.path(), "b.pdf", &Spec::new("b", 2).with_link());
    let out = t.path().join("out.pdf");
    assert_eq!(e.merger().merge(&[input(&a, 3), input(&b, 2)], &out).unwrap(), 5);

    let objs = qpdf_objects(&e.qpdf, &out);
    let pages = page_refs(&objs);
    assert_eq!(pages.len(), 5);
    let mut targets: Vec<usize> = Vec::new();
    for o in objs.values() {
        let v = &o["value"];
        if v["/Subtype"] == "/Link" {
            let dest = v["/Dest"][0].as_str().expect("el enlace conserva su destino");
            targets.push(pages.iter().position(|p| p == dest).expect("el destino es una página del resultado"));
        }
    }
    targets.sort();
    // a: pág. 1 -> pág. 3 (índice 2); b: su pág. 1 (global 4) -> su última (global 5, índice 4).
    assert_eq!(targets, vec![2, 4]);
}

#[test]
fn g1_form_fields_survive_with_their_values() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("a", 1).with_field("campoA", "valor A"));
    let b = write_spec(t.path(), "b.pdf", &Spec::new("b", 2).with_field("campoB", "valor B"));
    let out = t.path().join("out.pdf");
    e.merger().merge(&[input(&a, 1), input(&b, 2)], &out).unwrap();

    let objs = qpdf_objects(&e.qpdf, &out);
    let root = objs.values().find(|o| o["value"]["/Type"] == "/Catalog").unwrap();
    let form = &objs[&obj_key(root["value"]["/AcroForm"].as_str().expect("el resultado conserva /AcroForm"))]["value"];
    let fields: Vec<(String, String)> = form["/Fields"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            let v = &objs[&obj_key(f.as_str().unwrap())]["value"];
            (v["/T"].as_str().unwrap().trim_start_matches("u:").to_string(), v["/V"].as_str().unwrap().trim_start_matches("u:").to_string())
        })
        .collect();
    assert_eq!(fields, vec![("campoA".to_string(), "valor A".to_string()), ("campoB".to_string(), "valor B".to_string())]);
    // Cada campo cuelga de la página que le corresponde en el resultado.
    let pages = page_refs(&objs);
    for (i, f) in form["/Fields"].as_array().unwrap().iter().enumerate() {
        let p = objs[&obj_key(f.as_str().unwrap())]["value"]["/P"].as_str().unwrap().to_string();
        assert_eq!(pages.iter().position(|x| *x == p), Some([0, 1][i]), "el campo {i} apunta a su página");
    }
}

#[test]
fn g1_same_field_name_in_two_documents_does_not_lose_either() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("a", 1).with_field("nombre", "de A"));
    let b = write_spec(t.path(), "b.pdf", &Spec::new("b", 1).with_field("nombre", "de B"));
    let out = t.path().join("out.pdf");
    e.merger().merge(&[input(&a, 1), input(&b, 1)], &out).unwrap();
    let text = qdf(&e.qpdf, &out, None);
    // qpdf renombra el segundo campo (sufijo): ambos valores siguen en el resultado.
    assert!(text.contains("(de A)") && text.contains("(de B)"), "se perdió un valor:\n{text}");
}

#[test]
fn g1_fonts_and_page_text_survive_in_order() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("alfa", 2));
    let b = write_spec(t.path(), "b.pdf", &Spec::new("beta", 2));
    let out = t.path().join("out.pdf");
    e.merger().merge(&[input(&a, 2), input(&b, 2)], &out).unwrap();
    let text = qdf(&e.qpdf, &out, None);
    let order: Vec<usize> = ["(alfa p1)", "(alfa p2)", "(beta p1)", "(beta p2)"].iter().map(|n| pos(&text, n)).collect();
    assert!(order.windows(2).all(|w| w[0] < w[1]), "las páginas no quedaron en orden: {order:?}");
    assert!(text.contains("/BaseFont /Helvetica"), "se perdió la fuente");
}

#[test]
fn g1_rotation_and_page_sizes_survive() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = t.path().join("rot.pdf");
    // Página rotada 90° y de otro tamaño (A4), construida a partir de un PDF válido.
    let base = String::from_utf8(build_pdf(&Spec::new("rot", 1))).unwrap();
    let rotated = base.replace("/MediaBox [0 0 200 200]", "/MediaBox [0 0 595 842] /Rotate 90");
    // Los offsets cambian de longitud: qpdf repara el xref (código 3) y el PDF resultante es válido.
    fs::write(&a, rotated).unwrap();
    let b = write_pdf(t.path(), "b.pdf", 1);
    let out = t.path().join("out.pdf");
    e.merger().merge(&[input(&a, 1), input(&b, 1)], &out).unwrap();
    let objs = qpdf_objects(&e.qpdf, &out);
    let pages = page_refs(&objs);
    let first = &objs[&obj_key(&pages[0])]["value"];
    assert_eq!(first["/Rotate"], 90);
    assert_eq!(first["/MediaBox"][2], 595);
    assert_eq!(objs[&obj_key(&pages[1])]["value"]["/MediaBox"][2], 200);
}

// ----------------------------------------------------------------------------------- G2

#[test]
fn g2_qpdf_drops_source_outlines_but_per_document_bookmarks_can_be_added() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_spec(t.path(), "a.pdf", &Spec::new("a", 2).with_outline());
    let b = write_spec(t.path(), "b.pdf", &Spec::new("b", 3));
    let out = t.path().join("out.pdf");
    e.merger().merge(&[input(&a, 2), input(&b, 3)], &out).unwrap();

    // Hallazgo: la unión NO conserva los marcadores de origen (spec §12.3, «TODO-pages de qpdf»).
    let objs = qpdf_objects(&e.qpdf, &out);
    let root = objs.values().find(|o| o["value"]["/Type"] == "/Catalog").unwrap();
    assert!(root["value"].get("/Outlines").is_none(), "qpdf conservó /Outlines: el hallazgo G2 cambió");

    // Viabilidad: un segundo paso de qpdf con --update-from-json escribe un marcador por documento.
    let pages = page_refs(&objs);
    let catalog_ref = objs.iter().find(|(_, o)| o["value"]["/Type"] == "/Catalog").map(|(k, _)| k.trim_start_matches("obj:").to_string()).unwrap();
    let max_id = objs.keys().filter_map(|k| k.trim_start_matches("obj:").split(' ').next()?.parse::<u32>().ok()).max().unwrap();
    let (root_id, first_id, second_id) = (max_id + 1, max_id + 2, max_id + 3);
    let mut catalog = root["value"].clone();
    catalog["/Outlines"] = format!("{root_id} 0 R").into();
    let update = serde_json::json!({
        "version": 2,
        "qpdf": [
            {"jsonversion": 2},
            {
                format!("obj:{catalog_ref}"): {"value": catalog},
                format!("obj:{root_id} 0 R"): {"value": {"/Type": "/Outlines", "/First": format!("{first_id} 0 R"), "/Last": format!("{second_id} 0 R"), "/Count": 2}},
                format!("obj:{first_id} 0 R"): {"value": {"/Title": "u:a.pdf", "/Parent": format!("{root_id} 0 R"), "/Next": format!("{second_id} 0 R"), "/Dest": [pages[0], "/Fit"]}},
                format!("obj:{second_id} 0 R"): {"value": {"/Title": "u:b.pdf", "/Parent": format!("{root_id} 0 R"), "/Prev": format!("{first_id} 0 R"), "/Dest": [pages[2], "/Fit"]}},
            }
        ]
    });
    let upd = t.path().join("upd.json");
    fs::write(&upd, serde_json::to_vec(&update).unwrap()).unwrap();
    let marked = t.path().join("marked.pdf");
    let (code, text) = run_qpdf(
        &e.qpdf,
        &[&out.to_string_lossy(), &format!("--update-from-json={}", upd.display()), &marked.to_string_lossy()],
    );
    assert_eq!(code, 0, "{text}");

    // Verificación independiente: PDFium relee el resultado y las páginas no cambian.
    assert_eq!(e.reader.inspect(&marked, None).unwrap().pages, 5);
    let objs2 = qpdf_objects(&e.qpdf, &marked);
    let titles: Vec<String> = objs2
        .values()
        .filter_map(|o| o["value"]["/Title"].as_str().map(|s| s.trim_start_matches("u:").to_string()))
        .collect();
    assert!(titles.contains(&"a.pdf".to_string()) && titles.contains(&"b.pdf".to_string()), "{titles:?}");
}

// ----------------------------------------------------------------------------------- G3

fn encrypted_variants(e: &Engines, dir: &std::path::Path, pages: usize) -> Vec<(Enc, std::path::PathBuf)> {
    let plain = write_pdf(dir, "plano.pdf", pages);
    Enc::ALL
        .iter()
        .map(|enc| {
            let dst = dir.join(format!("cifrado_{enc:?}.pdf"));
            encrypt(&e.qpdf, &plain, &dst, "clave-usuario", "clave-dueño", *enc);
            (*enc, dst)
        })
        .collect()
}

use common::Engines;

#[test]
fn g3_needs_password_and_wrong_password_are_distinguished_for_every_encryption() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    for (enc, path) in encrypted_variants(e, t.path(), 4) {
        let p = path.to_string_lossy().into_owned();
        // Sin clave: PDFium da PasswordError y el análisis lo traduce a «necesita contraseña».
        let d = inspect_one(&e.reader, &p, None);
        assert_eq!((d.status, d.pages), (DocStatus::NeedsPassword, None), "{enc:?} sin clave");
        // Clave equivocada.
        let d = inspect_one(&e.reader, &p, Some("mala"));
        assert_eq!((d.status, d.pages), (DocStatus::WrongPassword, None), "{enc:?} clave mala");
        // La clave de usuario abre y cuenta páginas.
        let d = inspect_one(&e.reader, &p, Some("clave-usuario"));
        assert_eq!((d.status, d.pages), (DocStatus::Ok, Some(4)), "{enc:?} clave de usuario");
        // La de propietario también abre (PDFium la acepta).
        let d = inspect_one(&e.reader, &p, Some("clave-dueño"));
        assert_eq!((d.status, d.pages), (DocStatus::Ok, Some(4)), "{enc:?} clave de propietario");
    }
}

#[test]
fn g3_owner_only_encryption_opens_without_password_and_merges() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_pdf(t.path(), "plano.pdf", 3);
    let owner_only = t.path().join("solo_dueno.pdf");
    encrypt(&e.qpdf, &plain, &owner_only, "", "dueño", Enc::Aes256);
    let d = inspect_one(&e.reader, &owner_only.to_string_lossy(), None);
    assert_eq!((d.status, d.pages), (DocStatus::Ok, Some(3)));
    let out = t.path().join("out.pdf");
    assert_eq!(e.merger().merge(&[input(&owner_only, 3), input(&plain, 3)], &out).unwrap(), 6);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 6);
}

#[test]
fn g3_merges_encrypted_documents_with_their_own_passwords() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_spec(t.path(), "plano.pdf", &Spec::new("plano", 2));
    let mut inputs = vec![input(&plain, 2)];
    for (i, enc) in Enc::ALL.iter().enumerate() {
        let dst = t.path().join(format!("c{i}.pdf"));
        let pw = format!("clave {i} ñ\"'=#");
        encrypt(&e.qpdf, &plain, &dst, &pw, "dueño", *enc);
        inputs.push(MergeInput { path: dst, password: Some(pw.into()), pages: 2, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() });
    }
    let out = t.path().join("out.pdf");
    assert_eq!(e.merger().merge(&inputs, &out).unwrap(), 10);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 10, "el resultado se lee sin clave");
}

#[test]
fn g3_wrong_password_fails_without_leaking_it_and_without_a_partial_output() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_pdf(t.path(), "plano.pdf", 2);
    let enc = t.path().join("c.pdf");
    encrypt(&e.qpdf, &plain, &enc, "buena", "dueño", Enc::Aes256);
    let out = t.path().join("out.pdf.part");
    let err = e
        .merger()
        .merge(
            &[MergeInput { path: enc, password: Some("S3cr3t-mala".into()), pages: 2, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }, input(&plain, 2)],
            &out,
        )
        .unwrap_err();
    assert!(matches!(err, EngineError::Corrupt(_)), "{err:?}");
    assert!(!err.to_string().contains("S3cr3t-mala"), "la contraseña se filtró: {err}");
    assert!(!out.exists(), "no debe quedar un resultado a medias");
}

// ----------------------------------------------------------------------------------- Argumentos

#[test]
fn a_command_line_longer_than_the_windows_limit_still_merges() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let dir = t.path().join("c".repeat(100));
    fs::create_dir_all(&dir).unwrap();
    // 400 archivos con nombres de ~110 caracteres: la línea de comandos pasa de 45 000 caracteres,
    // por encima del límite de CreateProcess (32 767).
    let template = build_pdf(&Spec::new("x", 1));
    let inputs: Vec<MergeInput> = (0..400)
        .map(|i| {
            let p = dir.join(format!("{}{i:04}.pdf", "n".repeat(100)));
            fs::write(&p, &template).unwrap();
            input(&p, 1)
        })
        .collect();
    let line: usize = inputs.iter().map(|i| i.path.to_string_lossy().len() + 1).sum();
    assert!(line > 40_000, "la prueba debe superar el límite: {line}");
    let out = t.path().join("out.pdf");
    assert_eq!(e.merger().merge(&inputs, &out).unwrap(), 400);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 400);
}

#[test]
fn unusual_passwords_and_paths_survive_the_args_file() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_pdf(t.path(), "plano.pdf", 1);
    let folder = t.path().join("carpeta con ñ y # y espacios");
    fs::create_dir_all(&folder).unwrap();
    let mut inputs = Vec::new();
    // Contraseñas con espacios iniciales/finales, comillas, `=`, `#` y unicode.
    for (i, pw) in [" con espacios ", "comillas \" y '", "a=b=c", "#almohadilla", "ñandú€😀"].iter().enumerate() {
        let dst = folder.join(format!(" {i} # doc ñ.pdf"));
        encrypt(&e.qpdf, &plain, &dst, pw, "dueño", Enc::Aes256);
        inputs.push(MergeInput { path: dst, password: Some((*pw).into()), pages: 1, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() });
    }
    let out = folder.join("salida con ñ.pdf");
    assert_eq!(e.merger().merge(&inputs, &out).unwrap(), 5);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 5);
}

#[test]
fn passwords_are_not_visible_in_the_process_command_line() {
    use vali_pdf_batcher_lib::engine::qpdf::ArgsFile;
    let inputs = [MergeInput { path: "a.pdf".into(), password: Some("S3cr3t".into()), pages: 1, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }];
    let file = ArgsFile::for_merge(&inputs, std::path::Path::new("o.pdf.part")).unwrap();
    let cl = file.command_line();
    assert!(!cl.iter().any(|a| a.contains("S3cr3t")), "la contraseña va en la línea de comandos: {cl:?}");
    assert_eq!(cl.len(), 1);
    assert!(cl[0].starts_with('@'));
    // La contraseña sí está en el archivo de argumentos, que existe mientras dura la unión.
    assert!(fs::read_to_string(file.path()).unwrap().contains("--password=S3cr3t"));
}

// ----------------------------------------------------------------------------------- Verificación

#[test]
fn merge_reports_the_pages_really_written_not_the_declared_ones() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let b = write_pdf(t.path(), "b.pdf", 1);
    let out = t.path().join("out.pdf");
    // La interfaz declara 99 páginas para `a`, pero tiene 2: el motor debe contar el archivo escrito.
    assert_eq!(e.merger().merge(&[input(&a, 99), input(&b, 1)], &out).unwrap(), 3);
}

#[test]
fn a_lot_with_wrong_declared_pages_fails_instead_of_being_sealed_with_false_numbers() {
    use std::sync::atomic::AtomicBool;
    use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotStatus, MergeRequest};
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 2);
    let dest = t.path().join("salida");
    let req = MergeRequest {
        lots: vec![LotJob { n: 1, inputs: vec![input(&a, 7)], first: "a.pdf".into(), last: "a.pdf".into(), folder: String::new() }],
        dest: dest.clone(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: Default::default(),
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    };
    let res = run_merge(&req, &e.merger(), &AtomicBool::new(false), &mut |_| {});
    assert_eq!(res[0].status, LotStatus::Failed, "{res:?}");
    assert!(res[0].error.as_deref().is_some_and(|m| m.contains('7') && m.contains('2')), "{res:?}");
    assert!(fs::read_dir(&dest).map(|d| d.count()).unwrap_or(0) == 0, "no debe quedar ningún archivo (ni .part)");
}

// ----------------------------------------------------------------------------------- Errores

#[test]
fn damaged_and_empty_files_are_classified_by_the_real_reader() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let good = build_pdf(&Spec::new("ok", 6));

    let cases: Vec<(&str, Vec<u8>, DocStatus)> = vec![
        ("vacio.pdf", Vec::new(), DocStatus::Corrupt),
        ("texto.pdf", b"esto no es un pdf, solo texto".to_vec(), DocStatus::Corrupt),
        ("solo_cabecera.pdf", b"%PDF-1.4\n".to_vec(), DocStatus::Corrupt),
        ("sin_paginas.pdf", zero_page_pdf(), DocStatus::ZeroPages),
        ("cortado.pdf", good[..good.len() / 3].to_vec(), DocStatus::Corrupt),
    ];
    for (name, bytes, expected) in cases {
        let p = t.path().join(name);
        fs::write(&p, bytes).unwrap();
        let d = inspect_one(&e.reader, &p.to_string_lossy(), None);
        assert_eq!(d.status, expected, "{name}");
        assert!(d.pages.is_none() || d.pages == Some(0), "{name}: {:?}", d.pages);
    }
    // Un archivo que no existe tampoco debe tumbar el lector: no se pudo abrir, no está dañado.
    let d = inspect_one(&e.reader, &t.path().join("no-existe.pdf").to_string_lossy(), None);
    assert_eq!(d.status, DocStatus::Unreadable);
}

#[test]
fn merging_a_garbage_file_fails_cleanly_and_leaves_no_output() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let good = write_pdf(t.path(), "ok.pdf", 2);
    let bad = t.path().join("malo.pdf");
    fs::write(&bad, b"basura que no es PDF").unwrap();
    let out = t.path().join("out.pdf.part");
    let err = e.merger().merge(&[input(&good, 2), input(&bad, 1)], &out).unwrap_err();
    assert!(matches!(err, EngineError::Corrupt(_)), "{err:?}");
    assert!(!out.exists());
}

#[test]
fn merging_a_missing_file_fails_cleanly() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let good = write_pdf(t.path(), "ok.pdf", 1);
    let out = t.path().join("out.pdf.part");
    let err = e.merger().merge(&[input(&good, 1), input(&t.path().join("fantasma.pdf"), 1)], &out).unwrap_err();
    // Un archivo que no existe es un problema de lectura (clasificado «no se encuentra»), no un PDF dañado.
    assert!(matches!(err, EngineError::Io(_)), "{err:?}");
    assert_eq!(err.msg().code, "engine.tool.notFound");
    assert!(!out.exists());
}

#[test]
fn a_repairable_damaged_pdf_still_merges_and_pdfium_reads_the_result() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    // Offsets del xref incorrectos (se rompe al cambiar la longitud): qpdf repara y sale con código 3.
    let ok = write_pdf(t.path(), "ok.pdf", 1);
    let base = String::from_utf8(build_pdf(&Spec::new("rep", 2))).unwrap();
    let damaged = t.path().join("reparable.pdf");
    fs::write(&damaged, base.replace("%PDF-1.4\n", "%PDF-1.4\n% comentario que desplaza los offsets\n")).unwrap();
    let out = t.path().join("out.pdf");
    assert_eq!(e.merger().merge(&[input(&damaged, 2), input(&ok, 1)], &out).unwrap(), 3);
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 3);
}

// ------------------------------------------------------------------- rutas de más de 260

#[test]
fn paths_longer_than_260_chars_merge_and_count() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let mut deep = t.path().to_path_buf();
    for _ in 0..6 {
        deep.push("carpeta_con_un_nombre_bastante_largo_para_agotar_el_limite");
    }
    fs::create_dir_all(&deep).unwrap();
    let a = write_spec(&deep, "a.pdf", &Spec::new("a", 2));
    let b = write_spec(&deep, "b.pdf", &Spec::new("b", 1));
    let out = deep.join("resultado_largo.pdf.part");
    assert!(out.to_string_lossy().len() > 300, "la ruta de prueba debe superar los 260 caracteres");
    assert_eq!(e.merger().merge(&[input(&a, 2), input(&b, 1)], &out).unwrap(), 3);
    assert!(out.exists());
}

// ------------------------------------------------------------ «solo lectura» (cifrado de permisos)

#[test]
fn permission_only_encryption_is_flagged_read_only_and_still_merges() {
    use vali_pdf_batcher_lib::engine::qpdf::WithRestrictions;
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let plain = write_spec(t.path(), "plano.pdf", &Spec::new("p", 2));
    let restricted = t.path().join("restringido.pdf");
    let (code, text) = run_qpdf(
        &e.qpdf,
        &["--encrypt", "", "dueño-S3", "256", "--modify=none", "--extract=n", "--print=none", "--", &plain.to_string_lossy(), &restricted.to_string_lossy()],
    );
    assert!(code == 0 || code == 3, "{text}");
    let locked = t.path().join("con_clave.pdf");
    encrypt(&e.qpdf, &plain, &locked, "S3cr3t", "dueño", Enc::Aes256);

    let reader = WithRestrictions::new(&e.reader, e.qpdf.clone());
    let info = |p: &std::path::Path| inspect_one(&reader, &p.to_string_lossy(), None);
    let (plain_i, restricted_i, locked_i) = (info(&plain), info(&restricted), info(&locked));
    assert!(!plain_i.read_only, "un PDF sin cifrar no es de solo lectura");
    assert_eq!((restricted_i.status, restricted_i.pages, restricted_i.read_only), (DocStatus::Ok, Some(2), true));
    assert_eq!((locked_i.status, locked_i.read_only), (DocStatus::NeedsPassword, false));

    // Se une igualmente (spec §6.5).
    let out = t.path().join("out.pdf");
    let m = QpdfMerger::new(e.qpdf.clone());
    assert_eq!(m.merge(&[input(&plain, 2), input(&restricted, 2)], &out).unwrap(), 4);
}
