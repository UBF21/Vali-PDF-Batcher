use super::*;
use serde_json::json;

/// Flujo de objetos comprimido con zlib (como lo escribe qpdf o Word) con `objects` dentro, seguido de lo que vendría después en el archivo.
fn with_object_stream(objects: &str) -> Vec<u8> {
    let packed = miniz_oxide::deflate::compress_to_vec_zlib(objects.as_bytes(), 6);
    let mut pdf = format!("%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length {} >>\nstream\r\n", packed.len()).into_bytes();
    pdf.extend_from_slice(&packed);
    pdf.extend_from_slice(b"\nendstream\nendobj\n6 0 obj\n<< /Type /XRef /Root 1 0 R >>\nstream\n\x00\x01\nendstream\n%%EOF\n");
    pdf
}

const NONE: Candidates = Candidates { layers: false, signature: false };

#[test]
fn a_plain_pdf_without_the_names_is_ruled_out_and_never_needs_qpdf() {
    let pdf = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF";
    assert_eq!(prefilter(pdf), NONE);
}

#[test]
fn the_names_in_plain_objects_are_candidates_each_on_its_own() {
    let layers = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /OCProperties << /OCGs [3 0 R] >> >>\nendobj";
    assert_eq!(prefilter(layers), Candidates { layers: true, signature: false });
    let signed = b"%PDF-1.4\n9 0 obj\n<< /Type /Sig /ByteRange [0 10 20 30] /Contents <00> >>\nendobj";
    assert_eq!(prefilter(signed), Candidates { layers: false, signature: true });
}

#[test]
fn the_names_hidden_inside_a_compressed_object_stream_are_found() {
    let hidden = with_object_stream("1 0 << /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [3 0 R] /D << >> >> >> << /Type /Sig /ByteRange [0 1 2 3] >>");
    assert!(!hidden.windows(LAYERS.len()).any(|w| w == LAYERS), "el nombre no está a la vista en el archivo");
    assert_eq!(prefilter(&hidden), Candidates::ALL);
}

#[test]
fn a_compressed_object_stream_without_the_names_rules_them_out() {
    assert_eq!(prefilter(&with_object_stream("1 0 << /Type /Catalog /Pages 2 0 R >>")), NONE);
}

#[test]
fn an_unreadable_object_stream_leaves_everything_to_qpdf() {
    // Cifrado o con un filtro que no es Flate: los bytes no se inflan.
    let pdf = b"%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length 8 >>\nstream\n\x9a\x11\x02\xfe\x00\x10\xaa\x07\nendstream\nendobj";
    assert_eq!(prefilter(pdf), Candidates::ALL);
}

#[test]
fn a_file_that_cannot_be_read_or_is_too_big_is_a_candidate() {
    assert_eq!(prefilter_file(Path::new("Z:/no/existe/x.pdf")), Candidates::ALL);
    let t = tempfile::tempdir().unwrap();
    let small = t.path().join("a.pdf");
    std::fs::write(&small, b"%PDF-1.4\n%%EOF").unwrap();
    assert_eq!(prefilter_file(&small), NONE);
    let big = t.path().join("b.pdf");
    let f = std::fs::File::create(&big).unwrap();
    f.set_len(MAX_SCAN + 1).unwrap();
    assert_eq!(prefilter_file(&big), Candidates::ALL, "por encima del tope no se lee entero: decide qpdf");
}

fn qpdf_json_of(catalog: Value, extra: &[(&str, Value)]) -> Value {
    let mut objs = serde_json::Map::new();
    objs.insert("trailer".into(), json!({ "value": { "/Root": "1 0 R", "/Size": 9 } }));
    objs.insert("obj:1 0 R".into(), json!({ "value": catalog }));
    for (k, v) in extra {
        objs.insert((*k).into(), json!({ "value": v }));
    }
    json!({ "version": 2, "qpdf": [{ "jsonversion": 2 }, objs] })
}

#[test]
fn the_current_catalog_with_groups_has_layers_direct_or_indirect() {
    assert!(catalog_has_layers(&qpdf_json_of(json!({ "/OCProperties": { "/OCGs": ["3 0 R"] } }), &[])));
    let indirect = qpdf_json_of(json!({ "/OCProperties": "7 0 R" }), &[("obj:7 0 R", json!({ "/OCGs": "8 0 R" })), ("obj:8 0 R", json!(["3 0 R", "4 0 R"]))]);
    assert!(catalog_has_layers(&indirect));
}

#[test]
fn no_groups_or_properties_outside_the_catalog_are_not_layers() {
    assert!(!catalog_has_layers(&qpdf_json_of(json!({ "/OCProperties": { "/OCGs": [] } }), &[])), "sin grupos no hay capas");
    assert!(!catalog_has_layers(&qpdf_json_of(json!({ "/Type": "/Catalog" }), &[])));
    // Un `/OCProperties` suelto en otro objeto (resto de una revisión anterior) no cuenta: solo el del catálogo vigente.
    let stray = qpdf_json_of(json!({ "/Type": "/Catalog" }), &[("obj:5 0 R", json!({ "/OCProperties": { "/OCGs": ["3 0 R"] } }))]);
    assert!(!catalog_has_layers(&stray));
    assert!(!catalog_has_layers(&json!({})), "un JSON inesperado no rompe nada");
}

#[test]
fn a_signature_field_counts_only_with_a_value_also_when_nested() {
    // Lo que lista `qpdf --json-key=acroform` (fieldtype ya resuelto desde el padre en un campo anidado).
    let field = |fieldtype: &str, value: Value| json!({ "acroform": { "fields": [{ "fieldtype": "/Tx", "value": "u:x" }, { "fieldtype": fieldtype, "fullname": "Firmas.Firma1", "value": value }] } });
    assert!(has_signature(&field("/Sig", json!("91 0 R"))));
    assert!(!has_signature(&field("/Sig", Value::Null)), "un campo de firma vacío no es una firma");
    assert!(!has_signature(&field("/Tx", json!("u:firma"))));
    assert!(!has_signature(&json!({})));
}

#[test]
fn without_candidates_or_qpdf_what_pdfium_found_is_kept() {
    let t = tempfile::tempdir().unwrap();
    let plain = t.path().join("a.pdf");
    std::fs::write(&plain, b"%PDF-1.4\n%%EOF").unwrap();
    let found = DocFeatures { signed: true, xfa: true, layers: false };
    assert_eq!(complete(Path::new("Z:/no/existe/qpdf.exe"), &plain, None, found), found, "sin candidatos no se lanza nada");
    let maybe = t.path().join("b.pdf");
    std::fs::write(&maybe, b"%PDF-1.4\n1 0 obj << /OCProperties << >> /ByteRange [] >> endobj").unwrap();
    assert_eq!(complete(Path::new("Z:/no/existe/qpdf.exe"), &maybe, Some("clave"), DocFeatures::default()), DocFeatures::default(), "sin qpdf no se inventa nada");
}
