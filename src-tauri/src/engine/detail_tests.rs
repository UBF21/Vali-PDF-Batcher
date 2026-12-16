//! Los diagnósticos propios del motor (`Detail::Coded`) se traducen; solo el texto de qpdf/PDFium/el sistema (`Detail::Tool`) no.
use super::*;
use crate::i18n::{text, Locale, Msg};
use std::collections::BTreeMap;

fn no_params() -> BTreeMap<String, String> {
    BTreeMap::new()
}

/// Todos los `Detail::new("x")` y `Detail::new(&format!("jsonBad_{what}"))` escritos en el código del motor.
fn detail_names() -> Vec<String> {
    let mut names = Vec::new();
    for file in ["engine/qpdf.rs", "engine/qpdf_post.rs", "engine/qpdf_normalize.rs", "engine/pdfium.rs", "engine/mod.rs", "thumbs.rs"] {
        let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join(file)).unwrap();
        // Solo el código de producción: las pruebas de este archivo y de los demás no cuentan.
        let prod = src.split("#[cfg(test)]").next().unwrap();
        for part in prod.split("Detail::new(\"").skip(1) {
            names.push(part.split('"').next().unwrap().to_owned());
        }
    }
    // Los de `GeomError::detail` (normalizar el tamaño) se escriben como nombres, no como literales: se listan a mano.
    for name in ["normalizeBadBox", "normalizeBadSize", "normalizeBadRotate", "normalizeBadUnit", "normalizeBadTarget", "normalizeUnreadable", "normalizeVerify", "normalizePageCount", "normalizeFirstSize"] {
        names.push(name.to_owned());
    }
    for what in ["pages", "catalog", "bookmarks", "trailer", "info"] {
        names.push(format!("jsonBad_{what}"));
        names.push(format!("jsonFail_{what}"));
    }
    names.sort();
    names.dedup();
    names
}

#[test]
fn every_coded_detail_in_the_engine_has_a_spanish_and_an_english_text() {
    let names = detail_names();
    assert!(names.len() > 40, "se esperaban decenas de diagnósticos propios, hay {}", names.len());
    for name in names {
        let code = format!("engine.detail.{name}");
        for l in [Locale::Es, Locale::En] {
            let t = text(l, &code, &no_params());
            assert_ne!(t, code, "{code} no está en el catálogo {}", l.code());
        }
    }
}

#[test]
fn the_english_diagnostics_have_no_spanish_left() {
    let spanish = |s: &str| s.chars().any(|c| "áéíóúñ¿¡«»".contains(c.to_ascii_lowercase()));
    for name in detail_names() {
        let en = text(Locale::En, &format!("engine.detail.{name}"), &[("detail".to_owned(), "x".to_owned())].into_iter().collect());
        assert!(!spanish(&en), "{name}: {en}");
        assert!(!en.contains("$t("), "{name}: anidado sin resolver: {en}");
        let es = text(Locale::Es, &format!("engine.detail.{name}"), &no_params());
        assert!(!es.contains("$t("), "{name}: anidado sin resolver: {es}");
    }
}

#[test]
fn the_spanish_text_is_exactly_what_the_engine_always_said() {
    let es = |e: &EngineError| e.to_string();
    assert_eq!(es(&EngineError::Corrupt(Detail::new("noPages"))), "PDF dañado: el documento no tiene páginas");
    assert_eq!(es(&EngineError::Io(Detail::new("tempDir").with("detail", "sin espacio"))), "Error de lectura o escritura: no se pudo preparar la carpeta temporal: sin espacio");
    assert_eq!(es(&EngineError::Timeout(Detail::new("qpdfTimeout").with("secs", 30))), "El motor tardó demasiado: qpdf superó los 30 s y se detuvo");
    assert_eq!(es(&EngineError::Corrupt(Detail::new("bookmarkBadPage").with("title", "Cap 1").with("page", 9))), "PDF dañado: el marcador «Cap 1» apunta a la página 9, que no existe");
    assert_eq!(es(&EngineError::Corrupt("can't find startxref".into())), "PDF dañado: can't find startxref");
    assert_eq!(es(&EngineError::Io("Acceso denegado".into())), "Error de lectura o escritura: Acceso denegado");
    assert_eq!(es(&EngineError::NeedsPassword), "El PDF necesita contraseña");
}

#[test]
fn a_coded_error_renders_in_the_requested_language_and_a_tool_text_stays_as_it_came() {
    let coded = EngineError::Io(Detail::new("saveResult").with("detail", "disk full")).msg();
    assert_eq!(coded.render(Locale::En), "Read or write error: could not save the result: disk full");
    assert_eq!(coded.render(Locale::Es), "Error de lectura o escritura: no se pudo guardar el resultado: disk full");
    let corrupt = EngineError::Corrupt(Detail::new("noCatalog")).msg();
    assert_eq!(corrupt.render(Locale::En), "Damaged PDF: the PDF has no catalog");
    // Texto de la herramienta externa: viaja tal cual (la etiqueta que lo rodea sí se traduce).
    let tool = EngineError::Corrupt("qpdf: a.pdf: no se encuentra startxref".into()).msg();
    assert_eq!(tool.render(Locale::En), "Damaged PDF: qpdf: a.pdf: no se encuentra startxref");
    // Viaja por IPC con su código para que la interfaz lo traduzca al idioma actual.
    let ipc: serde_json::Value = serde_json::from_str(&coded.to_ipc(Locale::Es)).unwrap();
    assert_eq!(ipc["code"], "engine.detail.saveResult");
    assert_eq!(ipc["params"]["detail"], "disk full");
}

#[test]
fn nesting_resolves_the_catalog_text_but_never_a_variable_value() {
    let m = Msg::new("engine.detail.bookmarkNoPage").with("title", "$t(engine.err.leadIo) raro");
    assert_eq!(m.render(Locale::En), "Damaged PDF: the bookmark “$t(engine.err.leadIo) raro” has no destination page");
    assert_eq!(text(Locale::En, "engine.err.leadCorrupt", &no_params()), "Damaged PDF:");
}

#[test]
fn redaction_reaches_the_tool_text_and_the_parameters_of_a_coded_detail() {
    let hide = |t: &str| t.replace("s3cr3t", "***");
    assert_eq!(Detail::Tool("clave s3cr3t".into()).redacted(hide), Detail::Tool("clave ***".into()));
    let d = Detail::new("qpdfLaunch").with("detail", "falló con s3cr3t").redacted(hide);
    assert_eq!(d, Detail::new("qpdfLaunch").with("detail", "falló con ***"));
}

struct Bare;
impl PdfReader for Bare {
    fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
        Ok(Inspected { pages: 1 })
    }
}

#[test]
fn the_default_reader_errors_are_coded_and_unknown_codes_never_panic() {
    let render = Bare.render_first_page(Path::new("a.pdf"), None, 100).unwrap_err();
    assert_eq!(render.msg().render(Locale::En), "Read or write error: this reader does not draw pages");
    let info = Bare.page_info(Path::new("a.pdf"), None).unwrap_err();
    assert_eq!(info.to_string(), "Error de lectura o escritura: este lector no da detalles");
    assert_eq!(text(Locale::En, "engine.detail.noExiste", &no_params()), "engine.detail.noExiste");
}

#[test]
fn the_reader_startup_errors_are_coded_too() {
    use super::pdfium::InitError;
    assert_eq!(InitError::ThreadEnded.msg().render(Locale::En), "The PDF reading engine (PDFium) stopped before it started");
    assert_eq!(InitError::ThreadStart("denied".into()).msg().render(Locale::Es), "No se pudo iniciar el motor de lectura de PDF (PDFium): denied");
    assert_eq!(InitError::Load("LoadLibraryError".into()).msg().code, "engine.cmd.missingPdfium");
    assert_eq!(InitError::ThreadEnded.to_string(), "El motor de lectura de PDF (PDFium) terminó antes de iniciar");
}
