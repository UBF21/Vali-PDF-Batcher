//! Pruebas del cálculo puro de la normalización (spec F §7): tabla de casos y valores degenerados.
use super::*;

const EPS: f64 = 1e-3;

fn page(w: f64, h: f64) -> Rect {
    Rect::from_corners(0.0, 0.0, w, h)
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < EPS
}

fn near_pt(p: (f64, f64), x: f64, y: f64) -> bool {
    near(p.0, x) && near(p.1, y)
}

fn fit(v: Rect, rotate: i32, keep: bool) -> Option<Transform> {
    transform(v, rotate, 1.0, A4, FitMode::Fit, keep).unwrap()
}

#[test]
fn an_a4_page_in_its_usual_595_by_842_form_already_complies_and_is_not_touched() {
    assert_eq!(fit(page(595.0, 842.0), 0, true), None);
    assert_eq!(fit(page(595.28, 841.89), 0, true), None);
    assert_eq!(fit(page(842.0, 595.0), 0, true), None, "apaisada: el objetivo se gira");
}

#[test]
fn a_letter_page_fits_into_a4_scaled_and_centered_vertically() {
    let t = fit(page(612.0, 792.0), 0, true).unwrap();
    let s = 595.28 / 612.0;
    assert!(near(t.scale, s) && near(t.dx, 0.0) && near(t.dy, (841.89 - 792.0 * s) / 2.0));
    assert_eq!(t.media, A4);
    assert_eq!((t.rotate_out, t.turn), (0, 0));
    assert!(near_pt(t.point(0.0, 0.0), 0.0, t.dy));
    assert!(near_pt(t.point(612.0, 792.0), 595.28, t.dy + 792.0 * s));
    assert!(t.clip.is_some(), "con márgenes se recorta a la caja visible");
}

#[test]
fn filling_a_letter_page_covers_the_whole_a4_and_crops_only_the_other_side() {
    let t = transform(page(612.0, 792.0), 0, 1.0, A4, FitMode::Fill, true).unwrap().unwrap();
    let s = 841.89 / 792.0;
    assert!(near(t.scale, s));
    // Cubre el alto exacto y se pasa del ancho: dx negativo, el exceso queda fuera del MediaBox.
    assert!(near(t.dy, 0.0) && t.dx < 0.0 && near(t.dx, (595.28 - 612.0 * s) / 2.0));
    assert!(t.clip.is_none(), "al rellenar no hay márgenes");
    let (x0, _) = t.point(0.0, 0.0);
    let (x1, _) = t.point(612.0, 0.0);
    assert!(x0 < 0.0 && x1 > 595.28);
}

#[test]
fn a_landscape_page_keeps_its_orientation_and_goes_to_landscape_a4() {
    let t = fit(page(792.0, 612.0), 0, true).unwrap();
    assert_eq!(t.media, (A4.1, A4.0));
    assert!(near(t.scale, (841.89_f64 / 792.0).min(595.28 / 612.0)));
    assert_eq!(t.turn, 0);
}

#[test]
fn force_portrait_turns_a_landscape_page_90_degrees_inside_the_matrix() {
    let t = fit(page(792.0, 612.0), 0, false).unwrap();
    assert_eq!((t.media, t.turn, t.rotate_out), (A4, 90, 0));
    let s = (595.28_f64 / 612.0).min(841.89 / 792.0);
    assert!(near(t.scale, s));
    // La esquina inferior izquierda original queda arriba a la izquierda; la superior izquierda, arriba a la derecha.
    let top = 841.89 - t.dy;
    assert!(near_pt(t.point(0.0, 0.0), t.dx, top), "{:?}", t.point(0.0, 0.0));
    assert!(near_pt(t.point(0.0, 612.0), t.dx + 612.0 * s, top));
    // Una página que ya es vertical no se gira.
    assert_eq!(fit(page(595.0, 842.0), 0, false), None);
    assert_eq!(fit(page(612.0, 792.0), 0, false).unwrap().turn, 0);
}

#[test]
fn a_page_with_rotate_90_incorporates_the_rotation_and_leaves_rotate_zero() {
    // MediaBox 595x842 con /Rotate 90: se ve apaisada (842x595). Aunque mida lo mismo, hay que incorporar el giro.
    let t = fit(page(595.0, 842.0), 90, true).unwrap();
    assert_eq!((t.turn, t.rotate_out, t.media), (90, 0, (A4.1, A4.0)));
    // La esquina inferior izquierda del espacio de usuario queda arriba a la izquierda de la página mostrada.
    let (x, y) = t.point(0.0, 0.0);
    assert!(near(x, t.dx) && near(y, t.dy + 595.0 * t.scale), "{x} {y}");
}

#[test]
fn rotate_180_and_270_map_the_corners_to_where_the_viewer_puts_them() {
    let t = fit(page(612.0, 792.0), 180, true).unwrap();
    let s = t.scale;
    assert!(near_pt(t.point(0.0, 0.0), t.dx + 612.0 * s, t.dy + 792.0 * s), "abajo-izquierda pasa a arriba-derecha");
    assert!(near_pt(t.point(612.0, 792.0), t.dx, t.dy));
    let t = fit(page(612.0, 792.0), 270, true).unwrap();
    assert_eq!(t.media, (A4.1, A4.0));
    assert!(t.turn == 270 && near_pt(t.point(0.0, 0.0), t.dx + 792.0 * t.scale, t.dy), "abajo-izquierda pasa a abajo-derecha");
    // Los giros negativos y de más de una vuelta se reducen.
    assert_eq!(fit(page(612.0, 792.0), -90, true).unwrap().turn, 270);
    assert_eq!(fit(page(612.0, 792.0), 450, true).unwrap().turn, 90);
}

#[test]
fn the_spike_example_rotate_270_with_a_cropbox_gives_the_same_matrix() {
    // Spike N0, 08_rotate270_crop_array: caja visible [20 30 560 700], A4 apaisado, ajustar.
    let v = Rect::from_corners(20.0, 30.0, 560.0, 700.0);
    let t = transform_forced(v, 270, 1.0, A4, FitMode::Fit, true).unwrap();
    let want = [0.0, 1.10237, -1.10237, 0.0, 823.310185, -22.047407];
    assert!(t.matrix.iter().zip(want).all(|(a, b)| (a - b).abs() < 2e-3), "{:?}", t.matrix);
    assert_eq!(t.media, (A4.1, A4.0));
    assert_eq!(t.prefix_stream(Some(v)).lines().nth(1), Some("20 30 540 670 re W n"));
}

#[test]
fn a_displaced_cropbox_maps_its_corner_to_the_margin_not_to_the_origin() {
    let v = Rect::from_corners(30.0, 40.0, 500.0, 700.0);
    let t = transform_forced(v, 0, 1.0, A4, FitMode::Fit, true).unwrap();
    let s = (595.28_f64 / 470.0).min(841.89 / 660.0);
    assert!(near(t.scale, s));
    assert!(near_pt(t.point(30.0, 40.0), t.dx, t.dy));
    assert!(near_pt(t.point(500.0, 700.0), t.dx + 470.0 * s, t.dy + 660.0 * s));
    // Sin forzar, una página de ese tamaño con caja desplazada se consideraría «ya cumple» si midiera lo mismo que A4.
    let same = Rect::from_corners(10.0, 20.0, 605.0, 862.0);
    assert!(transform(same, 0, 1.0, A4, FitMode::Fit, true).unwrap().is_none());
    let forced = transform_forced(same, 0, 1.0, A4, FitMode::Fit, true).unwrap();
    assert!(near_pt(forced.point(10.0, 20.0), forced.dx, forced.dy));
}

#[test]
fn user_unit_scales_the_page_and_the_new_page_has_user_unit_one() {
    // 300x421 unidades de usuario con UserUnit 2 = 600x842 pt: siempre se trata (la página nueva no lleva UserUnit).
    let t = transform(page(300.0, 421.0), 0, 2.0, A4, FitMode::Fit, true).unwrap().unwrap();
    let s = (595.28_f64 / 600.0).min(841.89 / 842.0);
    assert!(near(t.scale, s));
    assert!(near(t.matrix[0], 2.0 * s) && near(t.matrix[3], 2.0 * s));
    assert!(near_pt(t.point(300.0, 421.0), t.dx + 600.0 * s, t.dy + 842.0 * s));
    // Con UserUnit 1 y el mismo tamaño en pt no se toca.
    assert!(transform(page(595.5, 842.0), 0, 1.0, A4, FitMode::Fit, true).unwrap().is_none());
    assert!(transform(page(600.0, 842.0), 0, 1.0, A4, FitMode::Fit, true).unwrap().is_some(), "4,7 pt de diferencia: se ajusta");
}

#[test]
fn a_target_given_in_landscape_is_taken_in_portrait_like_the_first_page_target() {
    let by_first = transform(page(612.0, 792.0), 0, 1.0, (841.89, 595.28), FitMode::Fit, true).unwrap().unwrap();
    assert_eq!(by_first.media, A4);
    assert_eq!(resolve_target(PageTarget::First, Some((842.0, 595.0))), Ok((595.0, 842.0)));
}

#[test]
fn resolve_target_knows_the_standard_sizes_and_rejects_nonsense() {
    assert_eq!(resolve_target(PageTarget::A4, None), Ok(A4));
    assert_eq!(resolve_target(PageTarget::Letter, None), Ok(LETTER));
    assert_eq!(resolve_target(PageTarget::Custom { w: 300.0, h: 200.0 }, None), Ok((200.0, 300.0)));
    for bad in [PageTarget::First, PageTarget::Custom { w: 0.0, h: 100.0 }, PageTarget::Custom { w: f64::NAN, h: 100.0 }, PageTarget::Custom { w: 100.0, h: 14_401.0 }, PageTarget::Custom { w: f64::INFINITY, h: 1.0 }] {
        assert_eq!(resolve_target(bad, None), Err(GeomError::BadTarget), "{bad:?}");
    }
}

#[test]
fn hostile_and_degenerate_values_are_errors_never_a_degenerate_mediabox() {
    let ok = page(100.0, 100.0);
    let run = |v: Rect, r: i32, u: f64, t: (f64, f64)| transform(v, r, u, t, FitMode::Fit, true).unwrap_err();
    assert_eq!(run(Rect::from_corners(0.0, 0.0, 0.0, 100.0), 0, 1.0, A4), GeomError::BadBox);
    assert_eq!(run(page(0.5, 100.0), 0, 1.0, A4), GeomError::BadSize);
    assert_eq!(run(page(100.0, 20_000.0), 0, 1.0, A4), GeomError::BadSize);
    assert_eq!(run(page(100.0, 100.0), 0, 500.0, A4), GeomError::BadSize, "UserUnit enorme: la página mostrada sale de rango");
    assert_eq!(run(ok, 45, 1.0, A4), GeomError::BadRotate);
    for u in [0.0, -1.0, f64::NAN, f64::INFINITY, 1e9] {
        assert_eq!(run(ok, 0, u, A4), GeomError::BadUnit, "{u}");
    }
    assert_eq!(run(ok, 0, 1.0, (f64::NAN, 100.0)), GeomError::BadTarget);
    assert_eq!(run(ok, 0, 1.0, (0.0, 100.0)), GeomError::BadTarget);
    assert!(Rect::from_values(&[0.0, 0.0, f64::NAN, 10.0]).is_none());
    assert!(Rect::from_values(&[0.0, 0.0, 10.0]).is_none());
    assert!(Rect::from_values(&[0.0, f64::INFINITY, 10.0, 10.0]).is_none());
    assert!(Rect::from_corners(0.0, 0.0, 1.0, 1.0).intersect(&Rect::from_corners(2.0, 2.0, 3.0, 3.0)).is_none());
    assert_eq!(clean_rotate(45), Err(GeomError::BadRotate));
    assert_eq!(clean_rotate(-90), Ok(270));
    // Un entero enorme tampoco entra en pánico (rem_euclid no desborda).
    assert_eq!(clean_rotate(i64::MAX), Err(GeomError::BadRotate), "i64::MAX no es múltiplo de 90");
    assert_eq!(clean_rotate(360 * 1_000_000 + 90), Ok(90));
}

#[test]
fn boxes_given_in_any_corner_order_are_normalized() {
    let r = Rect::from_values(&[595.0, 842.0, 0.0, 0.0]).unwrap();
    assert_eq!((r.x0, r.y0, r.x1, r.y1), (0.0, 0.0, 595.0, 842.0));
    let i = Rect::from_corners(0.0, 0.0, 10.0, 10.0).intersect(&Rect::from_corners(5.0, -5.0, 20.0, 5.0)).unwrap();
    assert_eq!((i.x0, i.y0, i.x1, i.y1), (5.0, 0.0, 10.0, 5.0));
}

#[test]
fn a_treated_page_is_idempotent_for_every_size_mode_and_orientation_choice() {
    let sizes = [(612.0, 792.0), (792.0, 612.0), (842.0, 1191.0), (420.0, 595.0), (500.0, 500.0), (595.0, 842.0), (1000.0, 100.0)];
    for (w, h) in sizes {
        for mode in [FitMode::Fit, FitMode::Fill] {
            for keep in [true, false] {
                for rotate in [0, 90, 180, 270] {
                    let Some(t) = transform(page(w, h), rotate, 1.0, A4, mode, keep).unwrap() else { continue };
                    let again = transform(page(t.media.0, t.media.1), 0, 1.0, A4, mode, keep).unwrap();
                    assert!(again.is_none(), "{w}x{h} rot {rotate} {mode:?} keep={keep}: la salida no cumple {:?}", t.media);
                }
            }
        }
    }
}

#[test]
fn annotation_rects_follow_the_same_matrix_as_the_content() {
    let t = fit(page(612.0, 792.0), 0, true).unwrap();
    let r = annot_rect(Rect::from_corners(100.0, 100.0, 200.0, 150.0), &t);
    let s = t.scale;
    assert!(near(r.x0, 100.0 * s) && near(r.x1, 200.0 * s) && near(r.y0, 100.0 * s + t.dy) && near(r.y1, 150.0 * s + t.dy));
    // Con giro de 90° el rectángulo intercambia ancho y alto.
    let t = fit(page(612.0, 792.0), 90, true).unwrap();
    let r = annot_rect(Rect::from_corners(100.0, 100.0, 200.0, 150.0), &t);
    assert!(near(r.width(), 50.0 * t.scale) && near(r.height(), 100.0 * t.scale), "{r:?}");
}

#[test]
fn quad_points_are_mapped_in_pairs_and_odd_lists_are_refused() {
    let t = fit(page(612.0, 792.0), 0, true).unwrap();
    let q = [10.0, 20.0, 30.0, 20.0, 10.0, 40.0, 30.0, 40.0];
    let m = map_points(&q, &t).unwrap();
    assert_eq!(m.len(), 8);
    assert!(near(m[0], 10.0 * t.scale) && near(m[1], 20.0 * t.scale + t.dy) && near(m[6], 30.0 * t.scale) && near(m[7], 40.0 * t.scale + t.dy));
    assert!(map_points(&q[..7], &t).is_none());
}

#[test]
fn xyz_destinations_transform_left_and_top_only_when_that_is_well_defined() {
    let t = fit(page(612.0, 792.0), 0, true).unwrap();
    let (l, tp) = xyz_dest(Some(10.0), Some(700.0), &t);
    assert!(near(l.unwrap(), 10.0 * t.scale) && near(tp.unwrap(), 700.0 * t.scale + t.dy));
    assert_eq!(xyz_dest(None, None, &t), (None, None));
    let (l, tp) = xyz_dest(None, Some(700.0), &t);
    assert!(l.is_none() && near(tp.unwrap(), 700.0 * t.scale + t.dy));
    // Con giro de 90° los ejes se cruzan: el `left` original pasa a ser el `top` nuevo.
    let r = fit(page(612.0, 792.0), 90, true).unwrap();
    let (l, tp) = xyz_dest(Some(10.0), None, &r);
    assert!(l.is_none() && near(tp.unwrap(), r.matrix[1] * 10.0 + r.matrix[5]));
    let (l, tp) = xyz_dest(Some(10.0), Some(700.0), &r);
    assert!(l.is_some() && tp.is_some());
}

#[test]
fn numbers_are_written_short_and_never_as_negative_zero() {
    assert_eq!(num(1.0), "1");
    assert_eq!(num(0.1 + 0.2), "0.3");
    assert_eq!(num(-0.0000001), "0");
    assert_eq!(num(595.28), "595.28");
    assert_eq!(num(-22.0474069), "-22.047407");
    assert_eq!(num(0.0), "0");
}

#[test]
fn the_prefix_stream_has_the_matrix_and_the_clip_only_when_asked_or_needed() {
    let t = fit(page(612.0, 792.0), 0, true).unwrap();
    let s = t.prefix_stream(None);
    assert!(s.starts_with("q ") && s.contains(" cm\n") && s.contains("0 0 612 792 re W n"), "{s}");
    let fill = transform(page(612.0, 792.0), 0, 1.0, A4, FitMode::Fill, true).unwrap().unwrap();
    assert!(!fill.prefix_stream(None).contains("re W n"));
    assert!(fill.prefix_stream(Some(page(612.0, 792.0))).contains("re W n"));
}
