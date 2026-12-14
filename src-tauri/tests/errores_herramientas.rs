//! Clasificador de errores de las herramientas (spec: errores de qpdf/PDFium traducidos, con el texto original como detalle
//! técnico) con qpdf y PDFium REALES sobre PDFs dañados y protegidos generados aquí. Se salta sola si faltan los binarios.
//! La única contraseña es la de pruebas inventada «clave-e2e».
mod common;

use common::*;
use std::path::{Path, PathBuf};
use std::process::Command;
use vali_pdf_batcher_lib::engine::{classify, Detail, EngineError, MergeInput, PdfMerger, PdfReader};
use vali_pdf_batcher_lib::i18n::Locale;

const PW: &str = "clave-e2e";

fn merge_err(e: &Engines, file: &Path, pw: Option<&str>, out: &Path) -> EngineError {
    let input = MergeInput::plain(file, pw.map(Into::into), 1);
    e.merger().merge(&[input], out).expect_err("la unión debía fallar")
}

fn coded(err: &EngineError) -> (String, String) {
    let m = err.msg();
    (m.code.clone(), classify::technical_detail(&m).unwrap_or_default().to_owned())
}

/// PDF protegido con la clave de pruebas (qpdf real, AES-256).
fn protected(e: &Engines, dir: &Path) -> PathBuf {
    let plain = write_pdf(dir, "plano.pdf", 2);
    let out = dir.join("protegido.pdf");
    let r = Command::new(&e.qpdf)
        .arg("--encrypt")
        .args([format!("--user-password={PW}"), format!("--owner-password={PW}"), "--bits=256".into(), "--".into()])
        .arg(&plain)
        .arg(&out)
        .output()
        .unwrap();
    assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
    out
}

#[test]
fn qpdf_real_failures_come_out_translated_with_the_original_text_as_detail() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("salida.pdf");
    let write = |name: &str, bytes: &[u8]| {
        let p = dir.path().join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    };
    let base = std::fs::read(write_pdf(dir.path(), "base.pdf", 2)).unwrap();

    // (archivo, código esperado, fragmento del texto original de qpdf que debe conservarse)
    let cases: Vec<(PathBuf, &str, &str)> = vec![
        (write("texto.pdf", b"esto no es un pdf\n"), "engine.tool.notPdf", "can't find PDF header"),
        (write("vacio.pdf", b""), "engine.tool.notPdf", "can't find PDF header"),
        (write("solo-cabecera.pdf", b"%PDF-1.4\n"), "engine.tool.unrecoverable", "unable to find trailer dictionary"),
        (
            write("sin-raiz.pdf", &String::from_utf8_lossy(&base).replace("/Root 1 0 R", "/Root 77 0 R").into_bytes()),
            "engine.tool.noRoot",
            "unable to find /Root dictionary",
        ),
        (write("sin-paginas.pdf", b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n"), "engine.tool.noPageTree", "root of pages tree"),
        (dir.path().join("no-existe.pdf"), "engine.tool.notFound", "No such file or directory"),
    ];
    for (file, code, fragment) in cases {
        let err = merge_err(e, &file, None, &out);
        let (got, raw) = coded(&err);
        assert_eq!(got, code, "{}: {err:?}", file.display());
        assert!(raw.contains(fragment), "{}: el detalle técnico debe conservar «{fragment}»: {raw}", file.display());
        // La frase traducida no deja el texto de qpdf a la vista, en ningún idioma.
        for l in [Locale::Es, Locale::En] {
            let shown = err.msg().render(l);
            assert!(!shown.contains(fragment), "{shown}");
            assert!(!shown.to_lowercase().contains("qpdf-x86") && !shown.contains("WARNING"), "{shown}");
        }
    }
    assert!(!out.exists(), "ninguna unión fallida deja salida");
}

#[test]
fn a_protected_pdf_without_or_with_a_wrong_password_is_translated_and_the_right_one_works() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let file = protected(e, dir.path());
    let out = dir.path().join("salida.pdf");
    for pw in [None, Some("otra-clave")] {
        let err = merge_err(e, &file, pw, &out);
        let (code, raw) = coded(&err);
        assert_eq!(code, "engine.tool.password", "{err:?}");
        assert!(raw.contains("invalid password"), "{raw}");
        assert!(!raw.contains("otra-clave"), "ninguna clave en el detalle técnico: {raw}");
        assert_eq!(err.msg().render(Locale::Es), "El PDF está protegido: la contraseña falta o no es correcta.");
    }
    assert_eq!(e.merger().merge(&[MergeInput::plain(&file, Some(PW.into()), 2)], &out).unwrap(), 2);
}

#[test]
fn a_destination_qpdf_cannot_write_keeps_the_destination_message_and_the_original_text() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let ok = write_pdf(dir.path(), "ok.pdf", 1);
    // Salida = una carpeta existente: qpdf dice «Permission denied» (E/S, no PDF dañado).
    let err = merge_err(e, &ok, None, dir.path());
    assert!(matches!(err, EngineError::Io(Detail::Coded(_))), "{err:?}");
    let (code, raw) = coded(&err);
    assert_eq!(code, "engine.detail.destWrite");
    assert!(raw.contains("Permission denied"), "{raw}");
    assert!(!err.msg().render(Locale::En).contains("Permission denied"));
    // Salida en una unidad que no existe: «No such file or directory» → no se encuentra.
    let drive = "ZYXWVUTSRQPONM".chars().find(|l| !Path::new(&format!("{l}:\\")).exists()).unwrap();
    let err = merge_err(e, &ok, None, Path::new(&format!("{drive}:/sin/salida.pdf")));
    assert_eq!(coded(&err).0, "engine.tool.notFound", "{err:?}");
}

#[test]
fn pdfium_real_error_codes_become_translated_messages_with_the_code_as_detail() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let text = dir.path().join("texto.pdf");
    std::fs::write(&text, b"esto no es un pdf\n").unwrap();
    // Formato inválido: FPDF_ERR_FORMAT (3), reconocido por su código, no por texto.
    let err = e.reader.inspect(&text, None).expect_err("PDFium no abre un texto");
    let (code, raw) = coded(&err);
    assert_eq!(code, "engine.tool.pdfiumFormat", "{err:?}");
    assert_eq!(raw, "FPDF_GetLastError = 3 (FPDF_ERR_FORMAT)");
    assert_eq!(err.msg().render(Locale::En), "Damaged PDF: the file does not have a valid PDF format.");
    // Archivo que no existe: pdfium-render lo devuelve como error de E/S del sistema (código 2), y se clasifica por ese número.
    let err = e.reader.inspect(&dir.path().join("no-existe.pdf"), None).expect_err("no existe");
    let (code, raw) = coded(&err);
    assert_eq!(code, "engine.tool.notFound", "{err:?}");
    assert!(raw.contains("(os error 2)"), "{raw}");
    // Protegido: FPDF_ERR_PASSWORD (4) sigue siendo «contraseña», no un error traducido de herramienta.
    let file = protected(e, dir.path());
    assert!(matches!(e.reader.inspect(&file, Some("otra-clave")), Err(EngineError::WrongPassword)));
    assert_eq!(e.reader.inspect(&file, Some(PW)).unwrap().pages, 2);
}

#[test]
fn the_error_names_which_input_of_the_batch_failed_even_when_it_is_staged_for_a_long_path() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let good = write_pdf(dir.path(), "buena año.pdf", 1);
    let bad = dir.path().join("rota ñandú.pdf");
    std::fs::write(&bad, b"no soy un pdf").unwrap();
    let last = write_pdf(dir.path(), "otra.pdf", 1);
    let out = dir.path().join("salida.pdf");
    let err = e.merger().merge(&[MergeInput::plain(&good, None, 1), MergeInput::plain(&bad, None, 1), MergeInput::plain(&last, None, 1)], &out).unwrap_err();
    let m = err.msg();
    assert_eq!(m.code, "engine.tool.notPdf");
    assert_eq!(m.params.get("file").map(String::as_str), Some("rota ñandú.pdf"), "{m:?}");
    // Con una ruta larga (se unen copias de nombre corto `N.pdf`) el nombre que se muestra sigue siendo el del original.
    let long_dir = dir.path().join("c".repeat(120)).join("d".repeat(120));
    std::fs::create_dir_all(&long_dir).unwrap();
    let long_bad = long_dir.join("larga rota.pdf");
    std::fs::write(&long_bad, b"no soy un pdf").unwrap();
    let err = e.merger().merge(&[MergeInput::plain(&good, None, 1), MergeInput::plain(&long_bad, None, 1)], &out).unwrap_err();
    assert_eq!(err.msg().params.get("file").map(String::as_str), Some("larga rota.pdf"), "{err:?}");
}
