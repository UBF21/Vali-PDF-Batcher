//! Destinos de página `[página /Tipo …]` (enlaces `/Dest` y `/A` GoTo, marcadores, destinos con nombre en `/Names /Dests` y `/Dests`):
//! cuando la página destino se normaliza, sus coordenadas viajan con la MISMA matriz que su contenido.
//!
//! Qué lleva coordenadas y qué no (PDF 32000-1, tabla 151):
//! - `/XYZ left top zoom`: dos coordenadas (cualquiera puede ser `null`); el `zoom` es un factor del visor, no de la página.
//! - `/FitH top`, `/FitBH top`: una coordenada vertical; `/FitV left`, `/FitBV left`: una horizontal.
//! - `/FitR left bottom right top`: un rectángulo, que se transforma como el `/Rect` de una anotación.
//! - `/Fit` y `/FitB`: muestran la página (o su caja de contenido) entera; no llevan coordenadas, así que no necesitan transformación.
//!
//! Con un giro de 90/270° incorporado a la matriz los ejes se cruzan: un `/FitH top=y` (línea horizontal en `y`) pasa a ser una
//! línea vertical, o sea un `/FitV left=x'`; por eso el tipo se intercambia (`FitH`↔`FitV`, `FitBH`↔`FitBV`) y se conserva la posición.
use super::{number, MAX_DEPTH};
use crate::engine::normalize::{annot_rect, xyz_dest, Rect, Transform};
use serde_json::Value;
use std::collections::HashMap;

/// Tipos de destino de página del PDF: lo que distingue un destino de una lista de referencias (`/Kids`, `/Annots`).
const DEST_KINDS: [&str; 8] = ["/XYZ", "/Fit", "/FitH", "/FitV", "/FitB", "/FitBH", "/FitBV", "/FitR"];

fn is_dest(arr: &[Value], moved: &HashMap<String, Transform>) -> bool {
    arr.len() >= 2 && arr[0].as_str().is_some_and(|r| moved.contains_key(r)) && arr[1].as_str().is_some_and(|k| DEST_KINDS.contains(&k))
}

/// Hay, dentro de `v` (a cualquier profundidad razonable), un destino hacia una página que se mueve.
pub fn has_dest(v: &Value, moved: &HashMap<String, Transform>, depth: usize) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    match v {
        Value::Array(a) => is_dest(a, moved) || a.iter().any(|x| has_dest(x, moved, depth + 1)),
        Value::Object(o) => o.values().any(|x| has_dest(x, moved, depth + 1)),
        _ => false,
    }
}

/// Parámetro `i` del destino: `Some(None)` si es `null`, `Some(Some(n))` si es un número y `None` si falta o no es ninguno de los dos.
fn param(arr: &[Value], i: usize) -> Option<Option<f64>> {
    match arr.get(i)? {
        Value::Null => Some(None),
        other => other.as_f64().map(Some),
    }
}

fn put(arr: &mut [Value], i: usize, v: Option<f64>) {
    if let Some(slot) = arr.get_mut(i) {
        *slot = v.map_or(Value::Null, number);
    }
}

fn move_xyz(arr: &mut [Value], t: &Transform) {
    let (Some(left), Some(top)) = (param(arr, 2), param(arr, 3)) else { return };
    let (l, tp) = xyz_dest(left, top, t);
    put(arr, 2, l);
    put(arr, 3, tp);
}

/// `/FitH`, `/FitBH` (`vertical`: un `top`) y `/FitV`, `/FitBV` (un `left`): la coordenada va por su eje; si la matriz cruza los ejes, el tipo se intercambia.
fn move_line(arr: &mut [Value], t: &Transform, kind: &str) {
    let Some(value) = param(arr, 2) else { return };
    let vertical_coord = kind.ends_with('H');
    let (l, tp) = if vertical_coord { xyz_dest(None, value, t) } else { xyz_dest(value, None, t) };
    let (new_kind, coord) = match (vertical_coord, t.swaps_axes()) {
        (true, false) => (kind.to_owned(), tp),
        (true, true) => (kind.replace('H', "V"), l),
        (false, false) => (kind.to_owned(), l),
        (false, true) => (kind.replace('V', "H"), tp),
    };
    arr[1] = Value::String(new_kind);
    put(arr, 2, coord);
}

fn move_rect(arr: &mut [Value], t: &Transform) {
    let numbers: Vec<f64> = (2..6).filter_map(|i| arr.get(i).and_then(Value::as_f64)).collect();
    let Some(r) = Rect::from_values(&numbers) else { return };
    let m = annot_rect(r, t);
    for (i, v) in [m.x0, m.y0, m.x1, m.y1].into_iter().enumerate() {
        put(arr, 2 + i, Some(v));
    }
}

/// Corrige las coordenadas de un destino ya reconocido (`arr[1]` es su tipo).
pub fn move_dest(arr: &mut [Value], t: &Transform) {
    let kind = arr[1].as_str().unwrap_or_default().to_owned();
    match kind.as_str() {
        "/XYZ" => move_xyz(arr, t),
        "/FitH" | "/FitBH" | "/FitV" | "/FitBV" => move_line(arr, t, &kind),
        "/FitR" => move_rect(arr, t),
        _ => {}
    }
}

/// Recorre `v` y corrige cada destino hacia una página movida con la matriz de ESA página (`moved`: referencia → matriz).
pub fn fix_dests(v: &mut Value, moved: &HashMap<String, Transform>, depth: usize) {
    if depth > MAX_DEPTH {
        return;
    }
    match v {
        Value::Array(a) => {
            if let Some(t) = a.first().and_then(Value::as_str).and_then(|r| moved.get(r)).filter(|_| is_dest(a, moved)) {
                move_dest(a, t);
            }
            a.iter_mut().for_each(|x| fix_dests(x, moved, depth + 1));
        }
        Value::Object(o) => o.values_mut().for_each(|x| fix_dests(x, moved, depth + 1)),
        _ => {}
    }
}

#[cfg(test)]
#[path = "normalize_dest_tests.rs"]
mod tests;
