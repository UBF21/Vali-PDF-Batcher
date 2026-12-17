//! Firma digital, XFA y capas (spec §17 R2) con los motores reales: qué detecta el análisis (PDFium + qpdf, también con flujos de objetos,
//! cifrado y firmas anidadas), qué hace de verdad la unión con cada caso (medido, no supuesto) y cuánto cuesta la detección con 500
//! documentos.
mod common;

use common::exotic;
use common::norm::{input, merge, objects, out_of, request};
use common::render::{color_bbox, rgb};
use common::*;
use serde_json::{Map, Value};
use std::path::Path;
use std::time::Instant;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::engine::qpdf::WithRestrictions;
use vali_pdf_batcher_lib::engine::{features, DocFeatures, PdfReader};
use vali_pdf_batcher_lib::models::DocStatus;

const PASSWORD: &str = "clave-e2e";

fn reader(e: &'static Engines) -> WithRestrictions<&'static vali_pdf_batcher_lib::engine::pdfium::PdfiumReader> {
    WithRestrictions::new(&e.reader, e.qpdf.clone())
}

fn features(e: &'static Engines, pdf: &Path, password: Option<&str>) -> DocFeatures {
    let d = inspect_one(&reader(e), &pdf.to_string_lossy(), password);
    assert_eq!(d.status, DocStatus::Ok, "{} se abre", pdf.display());
    d.features
}

const SIGNED: DocFeatures = DocFeatures { signed: true, xfa: false, layers: false };
const XFA: DocFeatures = DocFeatures { signed: false, xfa: true, layers: false };
const LAYERS: DocFeatures = DocFeatures { signed: false, xfa: false, layers: true };

#[test]
fn each_feature_is_detected_plain_with_object_streams_and_encrypted() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let cases = [
        (exotic::signed(t.path(), "firmado.pdf"), SIGNED),
        // PDFium no cuenta una firma colgada de `/Kids` de otro campo (medido): la completa qpdf.
        (exotic::signed_nested(t.path(), "firma-anidada.pdf"), SIGNED),
        (exotic::xfa(t.path(), "xfa.pdf"), XFA),
        (exotic::layers(t.path(), "capas.pdf"), LAYERS),
        (exotic::plain(t.path(), "normal.pdf"), DocFeatures::default()),
        (exotic::unsigned_field(t.path(), "sin-firmar.pdf"), DocFeatures::default()),
    ];
    for (pdf, want) in &cases {
        assert_eq!(features(e, pdf, None), *want, "tal cual: {}", pdf.display());
        let packed = exotic::with_object_streams(&e.qpdf, pdf);
        assert!(!std::fs::read(&packed).unwrap().windows(13).any(|w| w == b"/OCProperties"), "con flujos de objetos el catálogo no está a la vista");
        assert_eq!(features(e, &packed, None), *want, "con flujos de objetos: {}", pdf.display());
        let locked = exotic::encrypted(&e.qpdf, &packed, PASSWORD);
        assert_eq!(features(e, &locked, Some(PASSWORD)), *want, "cifrado y desbloqueado: {}", pdf.display());
    }
}

#[test]
fn a_locked_document_without_its_password_reports_nothing() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let locked = exotic::encrypted(&e.qpdf, &exotic::layers(t.path(), "capas.pdf"), PASSWORD);
    let d = inspect_one(&reader(e), &locked.to_string_lossy(), None);
    assert_eq!((d.status, d.features), (DocStatus::NeedsPassword, DocFeatures::default()));
}

fn catalog(objs: &Map<String, Value>) -> Value {
    objs.values().find(|o| o["value"]["/Type"] == "/Catalog").map(|o| o["value"].clone()).unwrap_or_default()
}

/// Une `pdf` con un PDF normal, tal como lo hace la app (sin normalizar) y devuelve el PDF unido.
fn union(e: &'static Engines, dir: &Path, pdf: &Path) -> std::path::PathBuf {
    let other = exotic::plain(dir, "otro.pdf");
    let out = dir.join(format!("salida-{}", pdf.file_stem().unwrap().to_string_lossy()));
    out_of(&merge(e, &request(&out, vec![input(pdf, 1, None), input(&other, 1, None)], None)))
}

#[test]
fn what_the_union_really_does_with_a_signature() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let out = union(e, t.path(), &exotic::signed(t.path(), "firmado.pdf"));
    let objs = objects(e, &out, None);
    let sig_fields: Vec<&Value> = objs.values().filter(|o| o["value"]["/FT"] == "/Sig").collect();
    let with_value = sig_fields.iter().filter(|f| f["value"]["/V"].is_string() || f["value"]["/V"].is_object()).count();
    let byte_range_kept = objs.values().any(|o| o["value"]["/ByteRange"].is_array());
    let still_signed = e.reader.inspect_full(&out, None).unwrap().1.signed;
    let len = std::fs::metadata(&out).unwrap().len();
    println!("MEDIDA firma tras unir: campos /Sig {}; con /V {with_value}; /ByteRange en la salida {byte_range_kept}; PDFium la cuenta como firmada {still_signed}; /SigFlags {}; bytes de la salida {len}", sig_fields.len(), catalog(&objs)["/AcroForm"]["/SigFlags"]);
    // Lo que se fija: el campo y su valor se copian, pero el /ByteRange describe los bytes del ORIGINAL, no los del PDF unido.
    assert!(byte_range_kept && still_signed, "la unión copia el diccionario de firma con su /ByteRange antiguo");
    assert!(len != 700, "el /ByteRange [0 100 400 200] (700 B) ya no cubre el archivo unido: la firma deja de ser válida");
}

#[test]
fn what_the_union_really_does_with_an_xfa_form() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let out = union(e, t.path(), &exotic::xfa(t.path(), "xfa.pdf"));
    let objs = objects(e, &out, None);
    let acro = catalog(&objs)["/AcroForm"].clone();
    let fields = objs.values().filter(|o| o["value"]["/FT"] == "/Tx").count();
    let detected = e.reader.inspect_full(&out, None).unwrap().1;
    println!("MEDIDA XFA tras unir: /XFA en la salida {}; campos AcroForm de texto {fields}; PDFium ve XFA {}", !acro["/XFA"].is_null(), detected.xfa);
    assert!(acro["/XFA"].is_null() && !detected.xfa, "la unión descarta el XFA");
    assert_eq!(fields, 1, "queda el campo AcroForm de respaldo");
}

#[test]
fn what_the_union_really_does_with_layers() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let src = exotic::layers(t.path(), "capas.pdf");
    let before = rgb(e, &src, 1, 612.0);
    assert!(color_bbox(&before, [0, 0, 255], 40).is_none(), "en el original la capa azul está oculta");
    let out = union(e, t.path(), &src);
    let objs = objects(e, &out, None);
    let after = rgb(e, &out, 1, 612.0);
    let (red, blue) = (color_bbox(&after, [255, 0, 0], 40).is_some(), color_bbox(&after, [0, 0, 255], 40).is_some());
    let props = !catalog(&objs)["/OCProperties"].is_null();
    println!("MEDIDA capas tras unir: /OCProperties en la salida {props}; roja visible {red}; azul (oculta en el original) visible {blue}");
    assert!(!props && red && blue, "la unión descarta /OCProperties: la capa oculta pasa a verse");
}

/// 500 documentos (450 normales, 50 con capas en flujos de objetos, 0 «quizá» falsos) como los vería el análisis de la app.
#[test]
fn detection_cost_with_500_documents() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let base = exotic::plain(t.path(), "base.pdf");
    let packed_layers = exotic::with_object_streams(&e.qpdf, &exotic::layers(t.path(), "capas.pdf"));
    let paths: Vec<String> = (0..500)
        .map(|i| {
            let p = t.path().join(format!("doc{i:03}.pdf"));
            std::fs::copy(if i % 10 == 0 { &packed_layers } else { &base }, &p).unwrap();
            p.to_string_lossy().into_owned()
        })
        .collect();
    let time = |r: &dyn PdfReader| {
        let start = Instant::now();
        let docs = vali_pdf_batcher_lib::analyze::inspect_all(r, &paths, &Default::default(), &mut |_, _| {});
        (start.elapsed(), docs.iter().filter(|d| d.features.layers).count())
    };
    time(&e.reader); // en frío la primera pasada paga la caché de disco: no se cuenta
    let (only_pdfium, _) = time(&e.reader);
    let (with_detection, layered) = time(&reader(e));
    assert_eq!(layered, 50);
    // Los mismos 500 sin ningún documento con capas: el filtro en Rust los descarta todos y qpdf no se lanza.
    for p in paths.iter().step_by(10) {
        std::fs::copy(&base, p).unwrap();
    }
    let (plain_only, none) = time(&reader(e));
    assert_eq!(none, 0);
    let one = Instant::now();
    let json = features::qpdf_json(&e.qpdf, &packed_layers, None).expect("qpdf lee el PDF");
    assert!(features::catalog_has_layers(&json));
    println!("MEDIDA 500 documentos: solo PDFium {only_pdfium:?}; con la detección y 50 con capas {with_detection:?}; con la detección y ninguno con capas {plain_only:?}; una confirmación con qpdf {:?}", one.elapsed());
}

