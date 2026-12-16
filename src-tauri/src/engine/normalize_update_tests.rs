//! Pruebas de `normalize_update` con un volcado REAL de `qpdf --json=2 --json-key=pages --json-key=qpdf` (fixtures/mixed.json, de un PDF
//! de 5 páginas: tamaño Carta heredado del nodo `/Pages`, una A4 que ya cumple, una con `/Rotate 90` + `CropBox` + `TrimBox` cuyo
//! `/Contents` y `/Annots` son referencias a arreglos, una con `UserUnit 2` sin contenido y una Carta apaisada), con enlaces, un campo
//! de formulario con `/AP`, `/OpenAction`, destinos `/XYZ` y marcadores por `/Dest` y por `/A` GoTo.
use super::*;
use crate::engine::{FitMode, PageTarget};
use serde_json::json;

const MIXED: &str = include_str!("fixtures/mixed.json");
const A4: (f64, f64) = (595.28, 841.89);

fn spec(mode: FitMode, keep: bool) -> NormalizeSpec {
    NormalizeSpec { target: PageTarget::A4, mode, keep_orientation: keep }
}

struct Fixture {
    objects: Map<String, Value>,
    pages: Vec<String>,
    max_id: u32,
}

fn mixed() -> Fixture {
    let v: Value = serde_json::from_str(MIXED).unwrap();
    Fixture {
        objects: v["qpdf"][1].as_object().unwrap().clone(),
        pages: v["pages"].as_array().unwrap().iter().map(|p| p["object"].as_str().unwrap().to_owned()).collect(),
        max_id: u32::try_from(v["qpdf"][0]["maxobjectid"].as_u64().unwrap()).unwrap(),
    }
}

fn run(f: &Fixture, s: &NormalizeSpec) -> Plan {
    build_update(&f.objects, &f.pages, f.max_id, A4, s).unwrap()
}

/// El valor (`value`) de un objeto del JSON de actualización.
fn upd<'a>(plan: &'a Plan, r: &str) -> &'a Value {
    &plan.update["qpdf"][1][format!("obj:{r}")]["value"]
}

fn nums(v: &Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(|n| n.as_f64().unwrap()).collect()
}

fn close(a: &[f64], b: &[f64]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() < 2e-3)
}

fn stream_text(plan: &Plan, id: u32) -> String {
    let b64 = plan.update["qpdf"][1][format!("obj:{id} 0 R")]["stream"]["data"].as_str().unwrap().to_owned();
    let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bits = Vec::new();
    for c in b64.chars().filter(|c| *c != '=') {
        let v = alphabet.find(c).unwrap() as u32;
        bits.extend((0..6).rev().map(|i| (v >> i) & 1));
    }
    let bytes: Vec<u8> = bits.as_chunks::<8>().0.iter().map(|b| b.iter().fold(0u8, |a, x| (a << 1) | *x as u8)).collect();
    String::from_utf8(bytes).unwrap()
}

#[test]
fn only_pages_that_do_not_comply_are_rewritten_and_new_streams_get_the_next_ids() {
    let f = mixed();
    let plan = run(&f, &spec(FitMode::Fit, true));
    assert_eq!(plan.treated, 4, "la página 2 ya es A4 de 595x842 y no se toca");
    let objs = plan.update["qpdf"][1].as_object().unwrap();
    assert!(!objs.contains_key("obj:4 0 R"), "la A4 no entra en la actualización");
    for r in ["3 0 R", "5 0 R", "6 0 R", "7 0 R"] {
        assert!(objs.contains_key(&format!("obj:{r}")), "{r}");
    }
    // Un flujo previo por página tratada (23..26, en orden de página) y un único `Q` compartido (27).
    for id in 23..=27 {
        assert!(objs[&format!("obj:{id} 0 R")]["stream"]["data"].is_string(), "{id}");
    }
    assert_eq!(stream_text(&plan, 27), "Q\n");
    assert!(stream_text(&plan, 23).starts_with("q ") && stream_text(&plan, 23).contains(" cm\n"));
    assert_eq!(plan.update["version"], 2);
}

#[test]
fn a_single_contents_stream_becomes_before_original_after() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    assert_eq!(upd(&plan, "3 0 R")["/Contents"], json!(["23 0 R", "10 0 R", "27 0 R"]));
    assert_eq!(upd(&plan, "7 0 R")["/Contents"], json!(["26 0 R", "10 0 R", "27 0 R"]));
}

#[test]
fn contents_that_is_a_reference_to_an_array_is_flattened_in_order() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    assert_eq!(upd(&plan, "5 0 R")["/Contents"], json!(["24 0 R", "10 0 R", "11 0 R", "27 0 R"]));
}

#[test]
fn a_page_without_contents_only_changes_its_boxes() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    let p = upd(&plan, "6 0 R");
    assert!(p.get("/Contents").is_none());
    assert!(close(&nums(&p["/MediaBox"]), &[0.0, 0.0, 595.28, 841.89]));
    assert!(p.get("/UserUnit").is_none(), "la página nueva no lleva UserUnit");
    assert_eq!(p["/Rotate"], 0);
}

#[test]
fn the_media_box_inherited_from_the_page_tree_is_resolved_and_written_explicitly() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    assert!(close(&nums(&upd(&plan, "3 0 R")["/MediaBox"]), &[0.0, 0.0, 595.28, 841.89]));
    assert!(close(&nums(&upd(&plan, "7 0 R")["/MediaBox"]), &[0.0, 0.0, 841.89, 595.28]), "apaisada: se respeta la orientación");
    // El nodo /Pages no se toca.
    assert!(!plan.update["qpdf"][1].as_object().unwrap().contains_key("obj:2 0 R"));
}

#[test]
fn rotate_cropbox_and_trimbox_are_removed_and_the_page_is_unrotated() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    let p = upd(&plan, "5 0 R");
    assert_eq!(p["/Rotate"], 0);
    assert!(p.get("/TrimBox").is_none());
    // Tenía CropBox: se deja igual a la MediaBox nueva (por si el árbol de páginas aportara otra heredada).
    assert_eq!(p["/CropBox"], p["/MediaBox"]);
    assert!(close(&nums(&p["/MediaBox"]), &[0.0, 0.0, 595.28, 841.89]));
}

#[test]
fn the_cropped_page_is_clipped_to_its_visible_box_before_the_content() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    let pre = stream_text(&plan, 24);
    assert!(pre.contains("10 10 820 570 re W n"), "{pre}");
    // Y las que tienen márgenes también (si no, lo que desborda la página original asomaría en ellos).
    assert!(stream_text(&plan, 23).contains("0 0 612 792 re W n"));
}

/// Imagen del punto `(x, y)` de la página 1 (Carta heredada → A4, ajustar) con una fórmula escrita aparte de `normalize.rs`.
fn letter_to_a4(x: f64, y: f64) -> (f64, f64) {
    let s = 595.28 / 612.0;
    (x * s, y * s + (841.89 - 792.0 * s) / 2.0)
}

/// Lo mismo para la página 3 (MediaBox 842x595, `/Rotate 90`, CropBox [10 10 830 580]): visible 820x570 mostrado 570x820.
fn rotated_cropped_to_a4(x: f64, y: f64) -> (f64, f64) {
    let s = (595.28_f64 / 570.0).min(841.89 / 820.0);
    let dx = (595.28 - 570.0 * s) / 2.0;
    let dy = (841.89 - 820.0 * s) / 2.0;
    ((y - 10.0) * s + dx, (820.0 - (x - 10.0)) * s + dy)
}

#[test]
fn link_rect_and_quadpoints_match_an_independent_implementation_of_the_matrix() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    let link = upd(&plan, "12 0 R");
    let (a, b) = (letter_to_a4(100.0, 100.0), letter_to_a4(200.0, 150.0));
    assert!(close(&nums(&link["/Rect"]), &[a.0, a.1, b.0, b.1]), "{:?}", link["/Rect"]);
    let q: Vec<f64> = [(100.0, 150.0), (200.0, 150.0), (100.0, 100.0), (200.0, 100.0)].iter().flat_map(|&(x, y)| {
        let p = letter_to_a4(x, y);
        [p.0, p.1]
    }).collect();
    assert!(close(&nums(&link["/QuadPoints"]), &q), "{:?}", link["/QuadPoints"]);
    // El enlace de la A4 que no se toca apunta a la A4: su destino no cambia.
    assert_eq!(link["/Dest"], json!(["4 0 R", "/XYZ", 50, 700, null]));
}

#[test]
fn an_annotation_with_appearance_keeps_its_ap_and_gets_the_new_rect() {
    let f = mixed();
    let plan = run(&f, &spec(FitMode::Fit, true));
    let w = upd(&plan, "13 0 R");
    assert_eq!(w["/AP"], f.objects["obj:13 0 R"]["value"]["/AP"]);
    assert_eq!((w["/T"].as_str(), w["/V"].as_str(), w["/FT"].as_str()), (Some("u:campo"), Some("u:valor"), Some("/Tx")));
    let (a, b) = (letter_to_a4(10.0, 120.0), letter_to_a4(150.0, 150.0));
    assert!(close(&nums(&w["/Rect"]), &[a.0, a.1, b.0, b.1]));
}

#[test]
fn annotations_listed_by_an_indirect_array_are_moved_with_the_rotated_page_matrix() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    let link = upd(&plan, "17 0 R");
    let (p, q) = (rotated_cropped_to_a4(20.0, 20.0), rotated_cropped_to_a4(80.0, 60.0));
    let want = [p.0.min(q.0), p.1.min(q.1), p.0.max(q.0), p.1.max(q.1)];
    assert!(close(&nums(&link["/Rect"]), &want), "{:?} {:?}", link["/Rect"], want);
}

#[test]
fn xyz_destinations_of_links_actions_bookmarks_and_the_open_action_follow_their_page() {
    let plan = run(&mixed(), &spec(FitMode::Fit, true));
    // GoTo del enlace de la página 3 hacia la página 1 (Carta heredada): usa la matriz de la página DE DESTINO.
    let goto = &upd(&plan, "17 0 R")["/A"]["/D"];
    let p = letter_to_a4(20.0, 600.0);
    assert_eq!(goto[0], "3 0 R");
    assert!(close(&[goto[2].as_f64().unwrap(), goto[3].as_f64().unwrap()], &[p.0, p.1]), "{goto}");
    assert!(goto[4].is_null());
    // Marcador por /Dest hacia la página 1.
    let m1 = &upd(&plan, "21 0 R")["/Dest"];
    let p = letter_to_a4(10.0, 780.0);
    assert!(close(&[m1[2].as_f64().unwrap(), m1[3].as_f64().unwrap()], &[p.0, p.1]), "{m1}");
    // Marcador por /A GoTo hacia la página 3 (girada y recortada).
    let m2 = &upd(&plan, "22 0 R")["/A"]["/D"];
    let p = rotated_cropped_to_a4(30.0, 500.0);
    assert!(close(&[m2[2].as_f64().unwrap(), m2[3].as_f64().unwrap()], &[p.0, p.1]), "{m2}");
    // /OpenAction hacia la página 2 (A4 sin tocar): el catálogo no cambia.
    assert!(!plan.update["qpdf"][1].as_object().unwrap().contains_key("obj:1 0 R"));
}

#[test]
fn filling_covers_the_page_and_adds_no_clip_unless_the_page_was_cropped() {
    let plan = run(&mixed(), &spec(FitMode::Fill, true));
    assert_eq!(plan.treated, 4);
    assert!(!stream_text(&plan, 23).contains("re W n"), "Carta rellenando A4: sin márgenes, sin recorte");
    assert!(stream_text(&plan, 24).contains("re W n"), "con CropBox siempre se recorta a la caja visible");
}

#[test]
fn force_portrait_turns_the_landscape_letter_page_and_keeps_the_media_box_vertical() {
    let plan = run(&mixed(), &spec(FitMode::Fit, false));
    assert!(close(&nums(&upd(&plan, "7 0 R")["/MediaBox"]), &[0.0, 0.0, 595.28, 841.89]));
    assert_eq!(upd(&plan, "7 0 R")["/Rotate"], 0);
    // La página 3 se ve vertical (570x820): sin giro adicional, pero se trata igual.
    assert!(close(&nums(&upd(&plan, "5 0 R")["/MediaBox"]), &[0.0, 0.0, 595.28, 841.89]));
}

#[test]
fn a_homogeneous_lot_changes_nothing_and_builds_no_update() {
    let mut f = mixed();
    for r in ["3 0 R", "5 0 R", "6 0 R", "7 0 R"] {
        let page = f.objects.get_mut(&format!("obj:{r}")).unwrap();
        page["value"] = json!({ "/Type": "/Page", "/Parent": "2 0 R", "/MediaBox": [0, 0, 595.28, 841.89] });
    }
    let plan = run(&f, &spec(FitMode::Fit, true));
    assert_eq!(plan.treated, 0);
    assert!(plan.update.is_null());
}

#[test]
fn the_output_check_accepts_the_result_and_rejects_pages_that_still_need_treatment() {
    let f = mixed();
    let s = spec(FitMode::Fit, true);
    let plan = run(&f, &s);
    // Se simula lo que hace qpdf: los objetos de la actualización sustituyen a los del original.
    let mut after = f.objects.clone();
    for (k, v) in plan.update["qpdf"][1].as_object().unwrap() {
        after.insert(k.clone(), v.clone());
    }
    check_output(&after, &f.pages, 5, A4, &s).unwrap();
    // Una página que sigue en Carta o con CropBox distinta, o un recuento distinto, no pasan.
    let mut letter = after.clone();
    letter.insert("obj:4 0 R".into(), json!({ "value": { "/Type": "/Page", "/MediaBox": [0, 0, 612, 792] } }));
    let e = check_output(&letter, &f.pages, 5, A4, &s).unwrap_err();
    assert!(matches!(&e, EngineError::Corrupt(Detail::Coded(m)) if m.code == "engine.detail.normalizeVerify" && m.params["page"] == "2"), "{e:?}");
    let mut cropped = after.clone();
    cropped.insert("obj:6 0 R".into(), json!({ "value": { "/Type": "/Page", "/MediaBox": [0, 0, 700, 900], "/CropBox": [0, 0, 595.28, 841.89] } }));
    assert!(check_output(&cropped, &f.pages, 5, A4, &s).is_err());
    assert!(check_output(&after, &f.pages, 4, A4, &s).is_err());
    // El mismo resultado SÍ vale con otro modo si ninguna página cambia de tamaño visible.
    check_output(&after, &f.pages, 5, A4, &spec(FitMode::Fill, true)).unwrap();
}

#[test]
fn an_inline_annotation_dictionary_is_moved_inside_the_page_itself() {
    let mut f = mixed();
    f.objects.get_mut("obj:3 0 R").unwrap()["value"]["/Annots"] = json!([{ "/Type": "/Annot", "/Subtype": "/Link", "/Rect": [100, 100, 200, 150] }, "12 0 R"]);
    let plan = run(&f, &spec(FitMode::Fit, true));
    let inline = &upd(&plan, "3 0 R")["/Annots"][0];
    let (a, b) = (letter_to_a4(100.0, 100.0), letter_to_a4(200.0, 150.0));
    assert!(close(&nums(&inline["/Rect"]), &[a.0, a.1, b.0, b.1]), "{inline}");
    assert_eq!(upd(&plan, "3 0 R")["/Annots"][1], "12 0 R");
}

#[test]
fn hostile_pages_fail_with_a_clear_error_and_never_loop_or_write_degenerate_boxes() {
    let s = spec(FitMode::Fit, true);
    let page_fail = |edit: &dyn Fn(&mut Value)| -> EngineError {
        let mut f = mixed();
        edit(&mut f.objects.get_mut("obj:3 0 R").unwrap()["value"]);
        build_update(&f.objects, &f.pages, f.max_id, A4, &s).unwrap_err()
    };
    let code = |e: &EngineError| match e {
        EngineError::Corrupt(Detail::Coded(m)) => (m.code.clone(), m.params.get("page").cloned().unwrap_or_default()),
        other => panic!("{other:?}"),
    };
    let zero = page_fail(&|p| p["/MediaBox"] = json!([0, 0, 0, 0]));
    let on_page_one = |name: &str| (format!("engine.detail.{name}"), "1".to_owned());
    assert_eq!(code(&zero), on_page_one("normalizeBadBox"));
    assert_eq!(code(&page_fail(&|p| p["/MediaBox"] = json!([0, 0, 1e9, 1e9]))), on_page_one("normalizeBadSize"));
    assert_eq!(code(&page_fail(&|p| p["/MediaBox"] = json!([0, 0, "x", 10]))), on_page_one("normalizeBadBox"));
    assert_eq!(code(&page_fail(&|p| p["/Rotate"] = json!(45))), on_page_one("normalizeBadRotate"));
    assert_eq!(code(&page_fail(&|p| p["/UserUnit"] = json!(-2))), on_page_one("normalizeBadUnit"));
    assert_eq!(code(&page_fail(&|p| p["/CropBox"] = json!([5000, 5000, 6000, 6000]))), on_page_one("normalizeBadBox"), "caja visible fuera de la MediaBox");
    // /Parent que se apunta a sí mismo: no hay MediaBox heredable y termina.
    let looped = page_fail(&|p| {
        p.as_object_mut().unwrap().remove("/MediaBox");
        p["/Parent"] = json!("3 0 R");
    });
    assert_eq!(code(&looped), on_page_one("normalizeBadBox"));
    // Objetivo inválido.
    let f = mixed();
    let e = build_update(&f.objects, &f.pages, f.max_id, (f64::NAN, 100.0), &s).unwrap_err();
    assert_eq!(code(&e).0, "engine.detail.normalizeBadTarget");
}

#[test]
fn a_page_reference_that_the_dump_does_not_contain_is_an_error() {
    let f = mixed();
    let e = build_update(&f.objects, &["99 0 R".to_owned()], f.max_id, A4, &spec(FitMode::Fit, true)).unwrap_err();
    assert!(matches!(&e, EngineError::Corrupt(Detail::Coded(m)) if m.code == "engine.detail.normalizeUnreadable" && m.params["page"] == "1"), "{e:?}");
}

#[test]
fn base64_matches_the_rfc_4648_vectors() {
    for (plain, coded) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foob", "Zm9vYg=="), ("fooba", "Zm9vYmE="), ("foobar", "Zm9vYmFy"), ("Q\n", "UQo=")] {
        assert_eq!(base64(plain.as_bytes()), coded);
    }
}
