//! Pruebas de las apariencias de anotaciones en páginas giradas (`normalize_ap.rs`): se envuelven, no se editan.
use super::*;
use crate::engine::normalize::transform;
use crate::engine::FitMode;

const A4: (f64, f64) = (595.28, 841.89);

fn t(rotate: i32) -> Transform {
    transform(Rect { x0: 0.0, y0: 0.0, x1: 612.0, y1: 792.0 }, rotate, 1.0, A4, FitMode::Fit, true).unwrap().unwrap()
}

/// Una matriz sin giro (página de 0°, tratada solo por tamaño).
fn unturned() -> Transform {
    transform(Rect { x0: 0.0, y0: 0.0, x1: 612.0, y1: 792.0 }, 0, 1.0, A4, FitMode::Fit, true).unwrap().unwrap()
}

fn objects() -> Map<String, Value> {
    let v = json!({
        "obj:7 0 R": { "stream": { "dict": { "/Type": "/XObject", "/Subtype": "/Form", "/BBox": [0, 0, 60, 30], "/Matrix": [0, 1, -1, 0, 0, 0], "/Filter": "/FlateDecode" } } },
        "obj:8 0 R": { "stream": { "dict": { "/BBox": [0, 0, 100, 50] } } },
        "obj:9 0 R": { "stream": { "dict": { "/Subtype": "/Form" } } },
        "obj:10 0 R": { "value": { "/On": "7 0 R", "/Off": "8 0 R" } },
    });
    v.as_object().unwrap().clone()
}

fn run(annot: Value, t: &Transform) -> (Value, NewObjects) {
    let objs = objects();
    let doc = Doc { objects: &objs };
    let mut new = NewObjects { next: 50, objects: Map::new() };
    let mut a = annot;
    rotate_appearances(&doc, &mut a, t, &mut new);
    (a, new)
}

fn form(new: &NewObjects, id: u32) -> &Value {
    &new.objects[&format!("obj:{id} 0 R")]["stream"]
}

#[test]
fn a_quarter_turn_wraps_the_appearance_in_a_rotated_form_with_the_transformed_bbox() {
    let t = t(90);
    let (a, new) = run(json!({ "/Subtype": "/Stamp", "/AP": { "/N": "7 0 R" } }), &t);
    assert_eq!(a["/AP"]["/N"], "50 0 R");
    let f = form(&new, 50);
    // /BBox [0 0 60 30] pasado por su /Matrix (giro de 90°): x' = -y, y' = x.
    let bbox: Vec<f64> = f["dict"]["/BBox"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    assert_eq!(bbox, [-30.0, 0.0, 0.0, 60.0]);
    assert_eq!(f["dict"]["/Resources"]["/XObject"]["/Fm0"], "7 0 R");
    let m: Vec<f64> = f["dict"]["/Matrix"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    assert_eq!(m, t.matrix[..4].iter().map(|v| (v / t.scale).round()).chain([0.0, 0.0]).collect::<Vec<_>>(), "solo el giro, sin escala ni traslación");
    assert_eq!(f["data"], base64(b"/Fm0 Do\n"));
    assert_eq!(new.next, 51);
}

#[test]
fn no_turn_or_the_norotate_flag_leave_the_appearance_alone() {
    let ap = json!({ "/Subtype": "/Stamp", "/AP": { "/N": "7 0 R" } });
    let (a, new) = run(ap.clone(), &unturned());
    assert_eq!(a, ap);
    assert!(new.objects.is_empty());
    let flagged = json!({ "/Subtype": "/FreeText", "/F": 20, "/AP": { "/N": "7 0 R" } });
    let (a, new) = run(flagged.clone(), &t(90));
    assert_eq!(a, flagged);
    assert!(new.objects.is_empty());
}

#[test]
fn state_dictionaries_and_all_appearance_kinds_are_wrapped_and_the_original_forms_stay_intact() {
    let (a, new) = run(json!({ "/Subtype": "/Widget", "/AP": { "/N": "10 0 R", "/D": "8 0 R" } }), &t(270));
    // Los estados se recorren por orden alfabético (`/Off` antes que `/On`).
    assert_eq!(a["/AP"]["/N"]["/Off"], "50 0 R");
    assert_eq!(a["/AP"]["/N"]["/On"], "51 0 R");
    assert_eq!(a["/AP"]["/D"], "52 0 R");
    assert_eq!(new.objects.len(), 3, "los formularios originales no se reescriben");
    assert!(!new.objects.contains_key("obj:7 0 R") && !new.objects.contains_key("obj:8 0 R"));
}

#[test]
fn a_shared_appearance_gets_one_wrapper_per_use_and_unreadable_ones_are_left_as_they_were() {
    let (a, new) = run(json!({ "/AP": { "/N": "8 0 R", "/R": "8 0 R" } }), &t(180));
    assert_eq!((a["/AP"]["/N"].as_str(), a["/AP"]["/R"].as_str()), (Some("50 0 R"), Some("51 0 R")));
    assert_eq!(new.objects.len(), 2);
    // Sin /BBox, referencia inexistente y /AP ausente: sin cambios y sin objetos nuevos.
    for annot in [json!({ "/AP": { "/N": "9 0 R" } }), json!({ "/AP": { "/N": "99 0 R" } }), json!({ "/Subtype": "/Link" })] {
        let (a, new) = run(annot.clone(), &t(90));
        assert_eq!(a, annot);
        assert!(new.objects.is_empty());
    }
}
