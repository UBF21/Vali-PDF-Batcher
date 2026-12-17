//! Límites del lote 3b de normalizar el tamaño con motores reales: capas opcionales (OCG), apariencias de anotaciones (`/AP` con `/Matrix`)
//! en páginas giradas, y formularios XFA. Los PDFs se fabrican a mano (`common::rawpdf`); se dibujan con PDFium antes y después.
mod common;

use common::norm::*;
use common::rawpdf::{n, Raw};
use common::render::*;
use common::sizes::{write, DocSpec, PageSpec};
use common::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use vali_pdf_batcher_lib::engine::{PdfMerger, PdfReader};

const RED: [u8; 3] = [255, 0, 0];
const BLUE: [u8; 3] = [0, 0, 255];
const GREEN: [u8; 3] = [0, 255, 0];

fn normalize(e: &'static Engines, pdf: &Path) -> u32 {
    merger(e).normalize_pages(pdf, &a4_fit(), &AtomicBool::new(false)).expect("normalizar")
}

// --------------------------------------------------------------------------------------------- capas opcionales

/// Carta con tres marcas: roja en la capa visible, azul en la capa OCULTA por defecto (`/D /OFF`) y negra sin capa. El `BDC` de cada
/// capa se abre en un flujo de `/Contents` y se cierra en el siguiente (la matriz se antepone y pospone al conjunto).
fn layers_doc(dir: &Path, name: &str) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [20 0 R 21 0 R] /D << /Order [20 0 R 21 0 R] /OFF [21 0 R] /ON [20 0 R] >> >> >>");
    r.obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>");
    r.obj(20, "<< /Type /OCG /Name (Visible) >>").obj(21, "<< /Type /OCG /Name (Oculta) >>");
    r.obj(10, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Properties << /L1 20 0 R /L2 21 0 R >> >> /Contents [50 0 R 51 0 R] /Annots [60 0 R] >>");
    r.stream(50, "", b"/OC /L1 BDC 1 0 0 rg 50 500 100 100 re f\n");
    r.stream(51, "", b"EMC /OC /L2 BDC 0 0 1 rg 300 500 100 100 re f EMC 0 g 50 100 100 100 re f\n");
    r.obj(60, "<< /Type /Annot /Subtype /Link /Rect [300 500 400 600] /Border [0 0 0] /OC 21 0 R /A << /S /URI /URI (http://example.com) >> >>");
    r.write(dir, name, 1)
}

fn ink(img: &image::RgbImage, c: [u8; 3]) -> Option<[f64; 4]> {
    color_bbox(img, c, 40)
}

#[test]
fn a_hidden_layer_stays_hidden_and_visible_content_stays_in_its_layer() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let pdf = layers_doc(t.path(), "capas.pdf");
    let before = rgb(e, &pdf, 1, 612.0);
    assert!(ink(&before, RED).is_some() && ink(&before, BLUE).is_none(), "PDFium respeta /OFF en el original");
    let red0 = ink(&before, RED).unwrap();
    assert_eq!(normalize(e, &pdf), 1);
    let after = rgb(e, &pdf, 1, A4.0);
    let ex = expect(&PageSpec::letter(), A4, false, true).expect("se trata");
    let (s, off) = ex.scale_and_offset();
    let want = [red0[0] * s + off.0, red0[1] * s + off.1, red0[2] * s + off.0, red0[3] * s + off.1];
    let gap = box_gap(ink(&after, RED).expect("la capa visible se sigue pintando"), want);
    assert!(gap <= 2.0, "la marca roja cae donde toca ({gap} px)");
    assert!(ink(&after, BLUE).is_none(), "la capa oculta no pinta tras normalizar");
    assert!(ink(&after, [0, 0, 0], ).is_some(), "el contenido sin capa sigue");
    structure_is_kept(e, &pdf);
    println!("MEDIDA capas: roja a {gap:.2} px de lo esperado; azul (oculta) sin tinta antes y después");
}

fn structure_is_kept(e: &Engines, pdf: &Path) {
    let objs = objects(e, pdf, None);
    let cat = objs.values().find(|o| o["value"]["/Type"] == "/Catalog").unwrap()["value"].clone();
    assert!(cat["/OCProperties"]["/D"]["/OFF"].is_array(), "el catálogo conserva /OCProperties y su /OFF: {cat}");
    assert_eq!(cat["/OCProperties"]["/OCGs"].as_array().map(Vec::len), Some(2));
    let page = &objs[&format!("obj:{}", page_refs(&objs)[0])]["value"];
    assert!(page["/Resources"]["/Properties"]["/L2"].is_string(), "los recursos /Properties no se tocan");
    let (_, annot) = annots(&objs, &page_refs(&objs)[0]).remove(0);
    assert!(annot["/OC"].is_string(), "la anotación conserva su capa (/OC)");
    let text = qdf(&e.qpdf, pdf, None);
    let (bdc, emc) = (text.matches(" BDC").count(), text.matches("EMC").count());
    assert_eq!((bdc, emc), (2, 2), "cada BDC conserva su EMC");
    assert!(text.find("/L1 BDC").unwrap() > text.find(" cm\n").unwrap(), "la matriz envuelve a las capas, no al revés");
}

#[test]
fn layers_after_a_real_union_are_reported_as_observed() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let a = layers_doc(t.path(), "a.pdf");
    let b = write(t.path(), "b.pdf", &DocSpec::new("plano", vec![PageSpec::a4()]));
    let res = merge(e, &request(&t.path().join("o"), vec![input(&a, 1, None), input(&b, 1, None)], Some(a4_fit())));
    let out = out_of(&res);
    let objs = objects(e, &out, None);
    let has_props = objs.values().any(|o| o["value"]["/OCProperties"].is_object());
    let img = rgb(e, &out, 1, A4.0);
    let (red, blue) = (ink(&img, RED).is_some(), ink(&img, BLUE).is_some());
    println!("MEDIDA unión con capas: /OCProperties en la salida {has_props}; roja visible {red}; azul (oculta en el original) visible {blue}");
    assert!(red && has_props == !blue, "o se conserva /OCProperties y la oculta sigue oculta, o se pierde y todo se ve");
    // HALLAZGO (no es del normalizador, que por sí solo conserva las capas: prueba anterior): `qpdf --pages` descarta /OCProperties del
    // catálogo, así que tras UNIR una capa oculta por defecto pasa a verse. Esta aserción fija lo observado; si la unión se corrige
    // (copiar /OCProperties al catálogo de salida), debe pasar a `assert!(has_props && !blue)`.
    assert!(!has_props && blue, "comportamiento actual de la unión con capas");
}

// --------------------------------------------------------------------------------------------- /AP con /Matrix

/// Anotaciones con apariencia cuyo `/Matrix` no es la identidad. `(Rect, BBox, Matrix, contenido, color)`; cada contenido deja una marca
/// de color asimétrica (no cuadrada ni simétrica) para que un giro mal aplicado se note.
type Ap = ([f64; 4], [f64; 4], [f64; 6], &'static str);

const APS: [Ap; 4] = [
    ([100.0, 600.0, 200.0, 650.0], [0.0, 0.0, 100.0, 50.0], [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "1 0 0 rg 0 0 50 50 re f 0 0 1 rg 90 40 10 10 re f"),
    ([300.0, 500.0, 330.0, 560.0], [0.0, 0.0, 60.0, 30.0], [0.0, 1.0, -1.0, 0.0, 0.0, 0.0], "0 1 0 rg 0 0 20 30 re f 1 0 1 rg 50 20 10 10 re f"),
    ([100.0, 400.0, 250.0, 440.0], [0.0, 0.0, 150.0, 40.0], [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "0 1 1 rg 0 0 30 40 re f"),
    ([350.0, 300.0, 450.0, 330.0], [0.0, 0.0, 30.0, 100.0], [0.0, -1.0, 1.0, 0.0, 0.0, 0.0], "1 0.5 0 rg 0 0 30 30 re f"),
];
/// Color de la marca principal de cada apariencia y su subtipo.
const AP_COLORS: [([u8; 3], &str); 4] = [(RED, "/Stamp"), (GREEN, "/Stamp"), ([0, 255, 255], "/FreeText"), ([255, 128, 0], "/Widget")];

fn six(m: [f64; 6]) -> String {
    m.iter().map(|v| n(*v)).collect::<Vec<_>>().join(" ")
}

fn ap_doc(dir: &Path, rotate: i32) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [90 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >> >>");
    r.obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>").obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    r.obj(10, &format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate {rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents 50 0 R /Annots [91 0 R 92 0 R 93 0 R 90 0 R] >>"));
    r.stream(50, "", b"0.8 g 20 20 20 20 re f\n");
    for (i, (rect, bbox, m, body)) in APS.iter().enumerate() {
        let ap = 70 + i;
        r.stream(ap, &format!("/Type /XObject /Subtype /Form /BBox [{} {} {} {}] /Matrix [{}]", n(bbox[0]), n(bbox[1]), n(bbox[2]), n(bbox[3]), six(*m)), body.as_bytes());
        let id = [91, 92, 93, 90][i];
        let extra = match AP_COLORS[i].1 {
            "/Widget" => " /FT /Tx /T (campo) /V (x)",
            "/FreeText" => " /DA (/F1 12 Tf 0 g) /Contents (texto)",
            _ => " /Name /Approved",
        };
        r.obj(id, &format!("<< /Type /Annot /Subtype {} /F 4 /Rect [{} {} {} {}] /AP << /N {ap} 0 R >>{extra} >>", AP_COLORS[i].1, n(rect[0]), n(rect[1]), n(rect[2]), n(rect[3])));
    }
    r.write(dir, &format!("ap{rotate}.pdf"), 1)
}

#[test]
fn appearances_with_non_identity_matrix_land_where_they_did_on_rotated_pages() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let mut worst = 0.0_f64;
    let mut compared = 0;
    for (rotate, compress) in [(0, false), (90, false), (270, false), (90, true), (180, false)] {
        let mut pdf = ap_doc(t.path(), rotate);
        if compress {
            let out = t.path().join("comprimido.pdf");
            let (code, text) = run_qpdf(&e.qpdf, &["--object-streams=generate", "--compress-streams=y", &pdf.to_string_lossy(), &out.to_string_lossy()]);
            assert!(code == 0 || code == 3, "{text}");
            pdf = out;
        }
        let spec = PageSpec::letter().rotated(rotate);
        let (w0, _) = spec_shown(&spec);
        let before = rgb(e, &pdf, 1, w0);
        let boxes0: Vec<Option<[f64; 4]>> = AP_COLORS.iter().map(|(c, _)| ink(&before, *c)).collect();
        assert!(boxes0[0].is_some() && boxes0[1].is_some() && boxes0[2].is_some(), "pág. rotada {rotate}: PDFium dibuja las apariencias del original");
        assert_eq!(normalize(e, &pdf), 1);
        let ex = expect(&spec, A4, false, true).expect("se trata");
        let after = rgb(e, &pdf, 1, ex.media.0);
        let (s, off) = ex.scale_and_offset();
        for (i, b0) in boxes0.iter().enumerate() {
            let Some(b0) = b0 else { continue };
            let want = [b0[0] * s + off.0, b0[1] * s + off.1, b0[2] * s + off.0, b0[3] * s + off.1];
            let got = ink(&after, AP_COLORS[i].0).unwrap_or_else(|| panic!("rotate {rotate}: la apariencia {i} desapareció"));
            let gap = box_gap(got, want);
            worst = worst.max(gap);
            compared += 1;
            assert!(gap <= 3.0, "rotate {rotate}, apariencia {i} ({}): salió en {got:?} y debía caer en {want:?} ({gap} px)", AP_COLORS[i].1);
        }
    }
    println!("MEDIDA apariencias (0/90/270/180, plano y comprimido): {compared} marcas comparadas, desvío máximo {worst:.2} px a 1 px/pt");
}

fn spec_shown(p: &PageSpec) -> (f64, f64) {
    if p.rotate.rem_euclid(180) == 90 { (p.h, p.w) } else { (p.w, p.h) }
}

// --------------------------------------------------------------------------------------------- XFA

fn xfa_doc(dir: &Path) -> PathBuf {
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [90 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> /XFA [(preamble) 80 0 R (template) 81 0 R (datasets) 82 0 R (postamble) 83 0 R] >> >>");
    r.obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>").obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    r.obj(10, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 50 0 R /Annots [90 0 R] >>");
    r.stream(50, "", b"BT /F1 24 Tf 50 700 Td (Formulario XFA de respaldo) Tj ET\n");
    r.stream(80, "", b"<xdp:xdp xmlns:xdp=\"http://ns.adobe.com/xdp/\">");
    r.stream(81, "", b"<template xmlns=\"http://www.xfa.org/schema/xfa-template/3.3/\"><subform name=\"f\"><field name=\"campo\"/></subform></template>");
    r.stream(82, "", b"<xfa:datasets xmlns:xfa=\"http://www.xfa.org/schema/xfa-data/1.0/\"><xfa:data><f><campo>valor</campo></f></xfa:data></xfa:datasets>");
    r.stream(83, "", b"</xdp:xdp>");
    r.stream(84, "/Type /XObject /Subtype /Form /BBox [0 0 140 30]", b"0 0 140 30 re S");
    r.obj(90, "<< /Type /Annot /Subtype /Widget /FT /Tx /T (campo) /V (valor) /F 4 /Rect [50 600 190 630] /AP << /N 84 0 R >> /P 10 0 R >>");
    r.write(dir, "xfa.pdf", 1)
}

fn has_xfa(objs: &serde_json::Map<String, serde_json::Value>) -> bool {
    objs.values().any(|o| o["value"]["/AcroForm"]["/XFA"].is_array() || o["value"]["/XFA"].is_array())
}

#[test]
fn an_xfa_form_is_normalized_and_the_fallback_acroform_fields_survive() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let pdf = xfa_doc(t.path());
    assert!(has_xfa(&objects(e, &pdf, None)));
    // 1) Normalizar el documento tal cual: el XFA (catálogo) no se toca; el campo AcroForm de respaldo sigue con su valor y Rect transformado.
    let copy = t.path().join("directo.pdf");
    std::fs::copy(&pdf, &copy).unwrap();
    assert_eq!(normalize(e, &copy), 1);
    let objs = objects(e, &copy, None);
    assert!(has_xfa(&objs), "normalizar por sí solo no descarta el XFA");
    let refs = page_refs(&objs);
    let (_, w) = annots(&objs, &refs[0]).remove(0);
    let ex = expect(&PageSpec::letter(), A4, false, true).unwrap();
    let want = ex.rect(&[50.0, 600.0, 190.0, 630.0]);
    assert!(rect_of(&w).iter().zip(want).all(|(g, x)| (g - x).abs() <= 0.5), "{:?} vs {want:?}", rect_of(&w));
    assert_eq!(w["/V"], "u:valor");
    // 2) Unir con otro PDF y normalizar: lo que sobrevive.
    let b = write(t.path(), "b.pdf", &DocSpec::new("plano", vec![PageSpec::letter()]));
    let res = merge(e, &request(&t.path().join("o"), vec![input(&pdf, 1, None), input(&b, 1, None)], Some(a4_fit())));
    let out = out_of(&res);
    let (code, check) = run_qpdf(&e.qpdf, &["--check", &out.to_string_lossy()]);
    assert!(code == 0 || code == 3, "qpdf --check: {check}");
    assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 2, "PDFium abre el resultado");
    let objs = objects(e, &out, None);
    let xfa = has_xfa(&objs);
    let refs = page_refs(&objs);
    let widgets: Vec<_> = annots(&objs, &refs[0]).into_iter().filter(|(_, v)| v["/Subtype"] == "/Widget").collect();
    println!("MEDIDA XFA tras unir+normalizar: /XFA en la salida {xfa}; campos AcroForm en la página 1: {}; valor {:?}", widgets.len(), widgets.first().map(|w| w.1["/V"].clone()));
    assert!(!xfa, "la unión del motor descarta el XFA (si apareciera aquí, habría un XFA desfasado de las páginas normalizadas)");
    assert_eq!(widgets.len(), 1);
    assert_eq!(widgets[0].1["/V"], "u:valor");
    assert!(e.reader.page_text(&out, None, 1, 10_000).unwrap().contains("XFA"), "el contenido de la página sigue");
}
