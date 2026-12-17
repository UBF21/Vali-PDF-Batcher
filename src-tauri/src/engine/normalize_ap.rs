//! Apariencias (`/AP`) de las anotaciones de una página cuyo giro se incorpora a la matriz (`/Rotate` 90/180/270 o «forzar vertical»).
//!
//! Un visor encaja la apariencia (`/BBox` pasado por `/Matrix`) en el `/Rect` de la anotación SIN rotarla: la rotación de la página
//! la aplica el propio `/Rotate`. Al dejar `/Rotate 0` y mover solo el `/Rect`, la apariencia saldría derecha y deformada (se medía
//! con PDFium: una marca de 100 x 50 pt quedaba en 18 x 69 px). La corrección: cada apariencia se envuelve en un formulario nuevo
//! cuyo `/Matrix` es el giro (sin escala ni traslación: de eso se ocupa el visor al encajar en el `/Rect` nuevo) y cuyo `/BBox` es la
//! caja de la apariencia original ya pasada por su `/Matrix`. El formulario original no se toca (así un `/AP` compartido por varias
//! anotaciones, o ya comprimido, sigue intacto) y solo cuesta ≈ 200 bytes por apariencia de una página girada.
//!
//! Anotaciones con la bandera `NoRotate` (bit 5 de `/F`) no giran con la página en el original: se dejan como estaban.
use super::{base64, is_ref, Doc};
use crate::engine::normalize::{Rect, Transform};
use serde_json::{json, Map, Value};

const NO_ROTATE: i64 = 16;
/// Entradas de `/AP` con apariencia (normal, de rollover y de pulsado).
const AP_KEYS: [&str; 3] = ["/N", "/R", "/D"];

/// Objetos nuevos del JSON de actualización (numerados a partir de `next`).
pub struct NewObjects {
    pub next: u32,
    pub objects: Map<String, Value>,
}

type M = [f64; 6];

/// El giro de la matriz de la página (sin escala ni traslación): entradas exactas 0 o ±1.
fn rotation(t: &Transform) -> M {
    let k = t.matrix[0].hypot(t.matrix[1]);
    let r = |v: f64| (v / k).round();
    [r(t.matrix[0]), r(t.matrix[1]), r(t.matrix[2]), r(t.matrix[3]), 0.0, 0.0]
}

fn bbox_through(b: &Rect, m: &M) -> Rect {
    let pts = [(b.x0, b.y0), (b.x1, b.y0), (b.x0, b.y1), (b.x1, b.y1)].map(|(x, y)| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]));
    let fold = |f: fn(f64, f64) -> f64, i: usize, s: f64| pts.iter().map(|p| if i == 0 { p.0 } else { p.1 }).fold(s, f);
    Rect { x0: fold(f64::min, 0, f64::MAX), y0: fold(f64::min, 1, f64::MAX), x1: fold(f64::max, 0, f64::MIN), y1: fold(f64::max, 1, f64::MIN) }
}

fn array(v: &[f64]) -> Value {
    Value::Array(v.iter().map(|n| json!((n * 1e6).round() / 1e6)).collect())
}

/// Formulario nuevo que dibuja la apariencia `stream` (referencia a un flujo) girada; `None` si no es un formulario legible.
fn wrap(doc: &Doc, stream: &str, rot: &M, new: &mut NewObjects) -> Option<String> {
    let dict = doc.objects.get(&format!("obj:{stream}"))?.get("stream")?.get("dict")?;
    let bbox = doc.numbers(dict.get("/BBox")?).and_then(|n| Rect::from_values(&n))?;
    let matrix: M = match dict.get("/Matrix").and_then(|m| doc.numbers(m)) {
        Some(m) => m.try_into().ok()?,
        None => [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
    };
    let inner = bbox_through(&bbox, &matrix);
    let id = new.next;
    new.next += 1;
    let dict = json!({
        "/Type": "/XObject", "/Subtype": "/Form", "/BBox": array(&[inner.x0, inner.y0, inner.x1, inner.y1]), "/Matrix": array(rot),
        "/Resources": { "/XObject": { "/Fm0": stream } },
    });
    new.objects.insert(format!("obj:{id} 0 R"), json!({ "stream": { "dict": dict, "data": base64(b"/Fm0 Do\n") } }));
    Some(format!("{id} 0 R"))
}

/// Una entrada de `/AP`: un flujo (referencia) o un diccionario de estados (`/On`, `/Off`…), directo o indirecto.
fn wrap_entry(doc: &Doc, entry: &Value, rot: &M, new: &mut NewObjects) -> Option<Value> {
    if let Some(r) = entry.as_str().filter(|s| is_ref(s)) {
        if doc.objects.get(&format!("obj:{r}")).is_some_and(|o| o.get("stream").is_some()) {
            return wrap(doc, r, rot, new).map(Value::String);
        }
    }
    let states = doc.deref(entry).as_object()?;
    let mut out = states.clone();
    for (name, state) in states {
        if let Some(w) = state.as_str().filter(|s| is_ref(s)).and_then(|r| wrap(doc, r, rot, new)) {
            out.insert(name.clone(), Value::String(w));
        }
    }
    Some(Value::Object(out))
}

/// Gira las apariencias de `annot` (ya copiada) si la matriz de su página lleva un giro; sin giro o con `NoRotate` no hace nada.
pub fn rotate_appearances(doc: &Doc, annot: &mut Value, t: &Transform, new: &mut NewObjects) {
    let no_rotate = annot.get("/F").and_then(|f| doc.number(f)).is_some_and(|f| (f as i64) & NO_ROTATE != 0);
    if t.turn == 0 || no_rotate {
        return;
    }
    let Some(mut ap) = annot.get("/AP").map(|a| doc.deref(a)).and_then(Value::as_object).cloned() else { return };
    let rot = rotation(t);
    for key in AP_KEYS {
        if let Some(w) = ap.get(key).and_then(|e| wrap_entry(doc, e, &rot, new)) {
            ap.insert(key.to_owned(), w);
        }
    }
    annot["/AP"] = Value::Object(ap);
}

#[cfg(test)]
#[path = "normalize_ap_tests.rs"]
mod tests;
