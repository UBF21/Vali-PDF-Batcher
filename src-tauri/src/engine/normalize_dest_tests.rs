//! Pruebas de los destinos de página al normalizar (`normalize_dest.rs`): cada tipo con la matriz sin giro y con giro de 90°.
use super::*;
use crate::engine::normalize::transform;
use crate::engine::FitMode;
use serde_json::json;

const A4: (f64, f64) = (595.28, 841.89);

fn t(w: f64, h: f64, rotate: i32) -> Transform {
    transform(Rect { x0: 0.0, y0: 0.0, x1: w, y1: h }, rotate, 1.0, A4, FitMode::Fit, true).unwrap().unwrap()
}

fn moved(t: &Transform) -> HashMap<String, Transform> {
    HashMap::from([("4 0 R".to_owned(), *t)])
}

fn fixed(dest: Value, t: &Transform) -> Value {
    let mut v = dest;
    fix_dests(&mut v, &moved(t), 0);
    v
}

fn num(v: &Value, i: usize) -> f64 {
    v[i].as_f64().unwrap_or_else(|| panic!("{v} [{i}] no es número"))
}

#[test]
fn fith_and_fitbh_move_their_top_with_the_vertical_scale_and_offset() {
    let t = t(612.0, 792.0, 0);
    for kind in ["/FitH", "/FitBH"] {
        let d = fixed(json!(["4 0 R", kind, 700]), &t);
        assert_eq!(d[1], kind);
        assert!((num(&d, 2) - (700.0 * t.scale + t.dy)).abs() < 1e-3, "{d}");
    }
}

#[test]
fn fitv_and_fitbv_move_their_left_with_the_horizontal_scale_and_offset() {
    let t = t(612.0, 792.0, 0);
    for kind in ["/FitV", "/FitBV"] {
        let d = fixed(json!(["4 0 R", kind, 100]), &t);
        assert_eq!(d[1], kind);
        assert!((num(&d, 2) - (100.0 * t.scale + t.dx)).abs() < 1e-3, "{d}");
    }
}

#[test]
fn fitr_transforms_the_whole_rectangle_like_an_annotation_rect() {
    let t = t(612.0, 792.0, 0);
    let d = fixed(json!(["4 0 R", "/FitR", 10, 20, 110, 220]), &t);
    let want = annot_rect(Rect { x0: 10.0, y0: 20.0, x1: 110.0, y1: 220.0 }, &t);
    let got: Vec<f64> = (2..6).map(|i| num(&d, i)).collect();
    assert!(got.iter().zip([want.x0, want.y0, want.x1, want.y1]).all(|(g, w)| (g - w).abs() < 1e-3), "{d}");
}

#[test]
fn null_coordinates_stay_null_and_never_become_zero() {
    let t = t(612.0, 792.0, 0);
    assert_eq!(fixed(json!(["4 0 R", "/FitH", null]), &t), json!(["4 0 R", "/FitH", null]));
    let d = fixed(json!(["4 0 R", "/XYZ", null, 700, null]), &t);
    assert!(d[2].is_null() && d[4].is_null() && d[3].as_f64().is_some(), "{d}");
}

#[test]
fn destinations_without_coordinates_need_no_transformation() {
    // /Fit y /FitB muestran la página (o su caja de contenido) entera: ninguna coordenada que mover.
    let t = t(612.0, 792.0, 90);
    for kind in ["/Fit", "/FitB"] {
        assert_eq!(fixed(json!(["4 0 R", kind]), &t), json!(["4 0 R", kind]));
    }
}

#[test]
fn with_a_quarter_turn_the_line_destinations_swap_axis_and_keep_their_position() {
    let t = t(612.0, 792.0, 90);
    assert!(t.swaps_axes());
    // Una línea horizontal a y=700 pasa a ser una línea vertical en x' = c*y + e.
    let d = fixed(json!(["4 0 R", "/FitH", 700]), &t);
    assert_eq!(d[1], "/FitV");
    assert!((num(&d, 2) - (t.matrix[2] * 700.0 + t.matrix[4])).abs() < 1e-3, "{d}");
    let d = fixed(json!(["4 0 R", "/FitBV", 100]), &t);
    assert_eq!(d[1], "/FitBH");
    assert!((num(&d, 2) - (t.matrix[1] * 100.0 + t.matrix[5])).abs() < 1e-3, "{d}");
    // Con un solo eje presente, la coordenada cambia de casilla.
    let d = fixed(json!(["4 0 R", "/XYZ", null, 700, null]), &t);
    assert!(d[3].is_null() && num(&d, 2) > 0.0, "{d}");
}

#[test]
fn only_destinations_of_moved_pages_are_touched_and_lists_of_references_are_not_destinations() {
    let t = t(612.0, 792.0, 0);
    let other = json!(["9 0 R", "/FitH", 700]);
    assert_eq!(fixed(other.clone(), &t), other);
    let kids = json!(["4 0 R", "5 0 R", "6 0 R"]);
    assert_eq!(fixed(kids.clone(), &t), kids);
    // Destinos con nombre: dentro de un árbol `/Names` y de un diccionario `/Dests`, a cualquier profundidad.
    let tree = json!({ "/Names": ["a", ["4 0 R", "/FitH", 700], "b", { "/D": ["4 0 R", "/FitV", 100] }] });
    let v = fixed(tree, &t);
    assert!((num(&v["/Names"][1], 2) - (700.0 * t.scale + t.dy)).abs() < 1e-3);
    assert!((num(&v["/Names"][3]["/D"], 2) - (100.0 * t.scale + t.dx)).abs() < 1e-3);
    assert!(has_dest(&json!([[["4 0 R", "/Fit"]]]), &moved(&t), 0));
}
