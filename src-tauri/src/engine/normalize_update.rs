//! Normalización del tamaño de página (spec F): construye, SIN E/S, el JSON de `qpdf --update-from-json` a partir del volcado
//! `qpdf --json=2 --json-key=qpdf` (objetos) y `--json-key=pages` (orden de páginas). La lectura, la escritura y la verificación
//! con el ejecutable viven en `qpdf_normalize.rs`; aquí solo hay datos, así se prueba con volcados reales guardados como texto.
use super::normalize::{self, annot_rect, map_points, num, xyz_dest, GeomError, Rect, Transform};
use super::{Detail, EngineError, NormalizeSpec};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

/// Cajas de página que se eliminan (la nueva `MediaBox` manda); `/CropBox` se escribe igual a ella si había una (también heredada).
const DROPPED_BOXES: [&str; 4] = ["/TrimBox", "/BleedBox", "/ArtBox", "/UserUnit"];
/// Listas planas de coordenadas de una anotación que viajan con la matriz.
const POINT_LISTS: [&str; 3] = ["/QuadPoints", "/Vertices", "/L"];
/// Profundidad máxima al recorrer un valor (un PDF hostil podría anidar sin fin) y al seguir `/Parent`.
const MAX_DEPTH: usize = 64;

/// Resultado de planificar: el JSON de actualización y las páginas tratadas (o `None` si no hay nada que hacer).
#[derive(Debug)]
pub struct Plan {
    pub update: Value,
    /// Páginas tratadas.
    pub treated: u32,
}

/// Una página inservible para normalizar (`n` desde 0): el diagnóstico lleva su número desde 1.
fn bad_page(n: usize, e: GeomError) -> EngineError {
    EngineError::Corrupt(Detail::new(e.detail()).with("page", n + 1))
}

fn unreadable(n: usize) -> EngineError {
    EngineError::Corrupt(Detail::new("normalizeUnreadable").with("page", n + 1))
}

fn is_ref(s: &str) -> bool {
    let mut parts = s.split(' ');
    let digits = |p: Option<&str>| p.is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()));
    digits(parts.next()) && digits(parts.next()) && parts.next() == Some("R") && parts.next().is_none()
}

/// Los objetos del volcado de qpdf (`"obj:N 0 R"` → `{"value": …}` o `{"stream": {"dict": …}}`).
struct Doc<'a> {
    objects: &'a Map<String, Value>,
}

impl<'a> Doc<'a> {
    fn value(&self, r: &str) -> Option<&'a Value> {
        self.objects.get(&format!("obj:{r}"))?.get("value")
    }

    /// Sigue referencias indirectas (con tope) hasta un valor directo.
    fn deref(&self, v: &'a Value) -> &'a Value {
        let mut cur = v;
        for _ in 0..8 {
            match cur.as_str().filter(|s| is_ref(s)).and_then(|r| self.value(r)) {
                Some(next) => cur = next,
                None => break,
            }
        }
        cur
    }

    fn number(&self, v: &'a Value) -> Option<f64> {
        self.deref(v).as_f64().filter(|n| n.is_finite())
    }

    fn numbers(&self, v: &'a Value) -> Option<Vec<f64>> {
        self.deref(v).as_array()?.iter().map(|n| self.number(n)).collect()
    }

    /// Valor de una clave heredable (`MediaBox`, `CropBox`, `Rotate`) subiendo por `/Parent`.
    fn inherited(&self, page: &'a Value, key: &str) -> Option<&'a Value> {
        let mut cur = page;
        for _ in 0..MAX_DEPTH {
            if let Some(v) = cur.get(key) {
                return Some(v);
            }
            cur = self.value(cur.get("/Parent")?.as_str()?)?;
        }
        None
    }
}

/// Geometría resuelta de una página: cajas (heredadas incluidas), giro y `UserUnit`.
struct Geom {
    media: Rect,
    visible: Rect,
    has_crop: bool,
    rotate: i32,
    user_unit: f64,
}

impl Geom {
    fn read(doc: &Doc, page: &Value) -> Result<Self, GeomError> {
        let boxed = |key: &str| -> Result<Option<Rect>, GeomError> {
            match doc.inherited(page, key) {
                None => Ok(None),
                Some(v) => doc.numbers(v).and_then(|n| Rect::from_values(&n)).map(Some).ok_or(GeomError::BadBox),
            }
        };
        let media = boxed("/MediaBox")?.ok_or(GeomError::BadBox)?;
        let crop = boxed("/CropBox")?;
        let visible = match crop {
            Some(c) => c.intersect(&media).ok_or(GeomError::BadBox)?,
            None => media,
        };
        let rotate = match doc.inherited(page, "/Rotate") {
            None => 0,
            Some(v) => doc.number(v).filter(|n| n.fract() == 0.0 && n.abs() < 1e9).map_or(Err(GeomError::BadRotate), |n| normalize::clean_rotate(n as i64))?,
        };
        let user_unit = page.get("/UserUnit").map_or(Some(1.0), |v| doc.number(v)).ok_or(GeomError::BadUnit)?;
        Ok(Self { media, visible, has_crop: crop.is_some(), rotate, user_unit })
    }

    /// `None` si la página ya cumple; una página con `CropBox` distinta de su `MediaBox` siempre se trata (y se recorta).
    fn plan(&self, target: (f64, f64), spec: &NormalizeSpec) -> Result<Option<Transform>, GeomError> {
        let args = (self.visible, self.rotate, self.user_unit, target, spec.mode, spec.keep_orientation);
        if self.visible == self.media {
            return normalize::transform(args.0, args.1, args.2, args.3, args.4, args.5);
        }
        let mut t = normalize::transform_forced(args.0, args.1, args.2, args.3, args.4, args.5)?;
        t.clip = Some(self.visible);
        Ok(Some(t))
    }
}

fn number(v: f64) -> Value {
    json!((v * 1e6).round() / 1e6)
}

fn rect_value(r: Rect) -> Value {
    json!([number(r.x0), number(r.y0), number(r.x1), number(r.y1)])
}

/// Elementos de `/Contents` (un flujo, un arreglo o una referencia a un arreglo) como lista de referencias.
fn contents_list(doc: &Doc, v: &Value) -> Vec<Value> {
    let flatten = |item: &Value| -> Vec<Value> {
        match item.as_str().filter(|s| is_ref(s)).and_then(|r| doc.value(r)) {
            Some(Value::Array(inner)) => inner.clone(),
            _ => vec![item.clone()],
        }
    };
    match v {
        Value::Array(items) => items.iter().flat_map(flatten).collect(),
        Value::String(_) => flatten(v),
        _ => Vec::new(),
    }
}

/// Anotación con `/Rect` y listas de puntos llevados por la matriz; el `/AP` no se toca (el visor lo encaja en el `Rect` nuevo).
fn move_annotation(doc: &Doc, annot: &Value, t: &Transform) -> Value {
    let mut out = annot.clone();
    if !out.is_object() {
        return out;
    }
    if let Some(r) = annot.get("/Rect").and_then(|v| doc.numbers(v)).and_then(|n| Rect::from_values(&n)) {
        out["/Rect"] = rect_value(annot_rect(r, t));
    }
    for key in POINT_LISTS {
        let moved = annot.get(key).and_then(|v| doc.numbers(v)).and_then(|n| map_points(&n, t));
        if let Some(points) = moved {
            out[key] = Value::Array(points.into_iter().map(number).collect());
        }
    }
    if let Some(lists) = annot.get("/InkList").and_then(Value::as_array) {
        let moved: Vec<Value> = lists.iter().map(|l| doc.numbers(l).and_then(|n| map_points(&n, t)).map_or_else(|| l.clone(), |p| Value::Array(p.into_iter().map(number).collect()))).collect();
        out["/InkList"] = Value::Array(moved);
    }
    out
}

/// La página con su `MediaBox` nueva, sin giro ni cajas sobrantes y con `/Contents = [antes, …originales, Q]`.
fn new_page(doc: &Doc, page: &Value, g: &Geom, t: &Transform, (pre, post): (u32, u32)) -> Value {
    let mut out = page.clone();
    let media = Rect { x0: 0.0, y0: 0.0, x1: t.media.0, y1: t.media.1 };
    out["/MediaBox"] = rect_value(media);
    out["/Rotate"] = json!(0);
    if g.has_crop {
        out["/CropBox"] = rect_value(media);
    }
    for key in DROPPED_BOXES {
        out.as_object_mut().map(|o| o.remove(key));
    }
    if let Some(contents) = page.get("/Contents") {
        let mut list = vec![json!(format!("{pre} 0 R"))];
        list.extend(contents_list(doc, contents));
        list.push(json!(format!("{post} 0 R")));
        out["/Contents"] = Value::Array(list);
    }
    out
}

/// Referencias (y posiciones de las anotaciones directas) de `/Annots`, que puede ser un arreglo directo o una referencia a uno.
fn annot_items(doc: &Doc, page: &Value) -> Vec<Value> {
    page.get("/Annots").map(|a| doc.deref(a)).and_then(Value::as_array).cloned().unwrap_or_default()
}

/// Mueve las anotaciones de una página: las indirectas van a `edits`; las directas (dentro de la propia página) se devuelven.
fn move_annotations(doc: &Doc, page_value: &mut Value, t: &Transform, edits: &mut BTreeMap<String, Value>) {
    let items = annot_items(doc, page_value);
    let mut direct = Vec::with_capacity(items.len());
    let mut any_direct = false;
    for item in &items {
        match item.as_str().filter(|s| is_ref(s)) {
            Some(r) => {
                let key = format!("obj:{r}");
                if let (false, Some(a)) = (edits.contains_key(&key), doc.value(r).filter(|v| v.is_object())) {
                    edits.insert(key, move_annotation(doc, a, t));
                }
                direct.push(item.clone());
            }
            None => {
                any_direct = true;
                direct.push(move_annotation(doc, item, t));
            }
        }
    }
    // Solo se reescribe `/Annots` de la página si trae anotaciones directas (si es indirecto, el arreglo no cambia).
    if any_direct && page_value.get("/Annots").is_some_and(Value::is_array) {
        page_value["/Annots"] = Value::Array(direct);
    }
}

/// Tipos de destino de página del PDF (`[página /XYZ …]`): lo que distingue un destino de una lista de referencias (`/Kids`, `/Annots`).
const DEST_KINDS: [&str; 8] = ["/XYZ", "/Fit", "/FitH", "/FitV", "/FitB", "/FitBH", "/FitBV", "/FitR"];

fn is_dest(arr: &[Value], moved: &HashMap<String, Transform>) -> bool {
    arr.len() >= 2 && arr[0].as_str().is_some_and(|r| moved.contains_key(r)) && arr[1].as_str().is_some_and(|k| DEST_KINDS.contains(&k))
}

fn has_dest(v: &Value, moved: &HashMap<String, Transform>, depth: usize) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    match v {
        Value::Array(a) => is_dest(a, moved) || a.iter().any(|x| has_dest(x, moved, depth + 1)),
        Value::Object(o) => o.values().any(|x| has_dest(x, moved, depth + 1)),
        _ => false,
    }
}

fn number_or_null(v: &Value) -> Option<Option<f64>> {
    match v {
        Value::Null => Some(None),
        other => other.as_f64().map(Some),
    }
}

/// Corrige `left`/`top` de un destino `[página /XYZ left top zoom]` (y los `/FitH`, `/FitV` en lo que tenga sentido).
fn move_dest(arr: &mut [Value], t: &Transform) {
    let kind = arr[1].as_str().unwrap_or_default().to_owned();
    let get = |i: usize| arr.get(i).and_then(number_or_null);
    let (left, top) = match kind.as_str() {
        "/XYZ" => (get(2), get(3)),
        "/FitH" | "/FitBH" => (Some(None), get(2)),
        "/FitV" | "/FitBV" => (get(2), Some(None)),
        _ => return,
    };
    let (Some(l), Some(tp)) = (left, top) else { return };
    let (nl, nt) = xyz_dest(l, tp, t);
    let put = |arr: &mut [Value], i: usize, v: Option<f64>| {
        if let (Some(v), Some(slot)) = (v, arr.get_mut(i)) {
            *slot = number(v);
        }
    };
    match kind.as_str() {
        "/XYZ" => {
            put(arr, 2, nl);
            put(arr, 3, nt);
        }
        "/FitH" | "/FitBH" => put(arr, 2, nt),
        _ => put(arr, 2, nl),
    }
}

fn fix_dests(v: &mut Value, moved: &HashMap<String, Transform>, depth: usize) {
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

/// Destinos de enlaces internos (`/Dest`, `/A` GoTo), de marcadores (`/Outlines`) y con nombre que apuntan a una página tratada.
fn move_destinations(doc: &Doc, moved: &HashMap<String, Transform>, edits: &mut BTreeMap<String, Value>) {
    if moved.is_empty() {
        return;
    }
    for (key, obj) in doc.objects {
        let current = edits.get(key).or_else(|| obj.get("value"));
        let Some(current) = current.filter(|v| has_dest(v, moved, 0)) else { continue };
        let mut fixed = current.clone();
        fix_dests(&mut fixed, moved, 0);
        edits.insert(key.clone(), fixed);
    }
}

/// Flujo nuevo con `data` (en base64) y sin diccionario propio: qpdf pone `/Length` y comprime si procede.
fn stream_object(text: &str) -> Value {
    json!({ "stream": { "dict": {}, "data": base64(text.as_bytes()) } })
}

/// Base64 estándar con relleno (el formato de `data` de los flujos del JSON v2 de qpdf).
pub fn base64(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(char::from(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize]));
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Una página del documento con su geometría y, si no cumple, lo que hay que hacerle.
struct Planned<'a> {
    r: &'a str,
    page: &'a Value,
    geom: Geom,
    t: Option<Transform>,
}

fn plan_pages<'a>(doc: &Doc<'a>, pages: &'a [String], target: (f64, f64), spec: &NormalizeSpec) -> Result<Vec<Planned<'a>>, EngineError> {
    pages
        .iter()
        .enumerate()
        .map(|(n, r)| {
            let page = doc.value(r).filter(|v| v.is_object()).ok_or_else(|| unreadable(n))?;
            let geom = Geom::read(doc, page).map_err(|e| bad_page(n, e))?;
            let t = geom.plan(target, spec).map_err(|e| bad_page(n, e))?;
            Ok(Planned { r, page, geom, t })
        })
        .collect()
}

/// El JSON de `--update-from-json` que normaliza todas las páginas de `pages` (referencias en orden) al tamaño `target` (vertical,
/// en pt) y cuántas trata. `max_id` es el mayor número de objeto del archivo: los flujos nuevos van después.
pub fn build_update(objects: &Map<String, Value>, pages: &[String], max_id: u32, target: (f64, f64), spec: &NormalizeSpec) -> Result<Plan, EngineError> {
    normalize::check_target(target).map_err(|e| EngineError::Corrupt(Detail::new(e.detail())))?;
    let doc = Doc { objects };
    let planned = plan_pages(&doc, pages, target, spec)?;
    let todo: Vec<(&Planned, Transform)> = planned.iter().filter_map(|p| p.t.map(|t| (p, t))).collect();
    let treated = u32::try_from(todo.len()).map_err(|_| bad_page(0, GeomError::BadSize))?;
    if treated == 0 {
        return Ok(Plan { update: Value::Null, treated: 0 });
    }
    let post = max_id + treated + 1;
    let (mut edits, mut moved, mut out) = (BTreeMap::new(), HashMap::new(), Map::new());
    for (k, (p, t)) in (1..).zip(&todo) {
        let mut value = new_page(&doc, p.page, &p.geom, t, (max_id + k, post));
        move_annotations(&doc, &mut value, t, &mut edits);
        edits.insert(format!("obj:{}", p.r), value);
        out.insert(format!("obj:{} 0 R", max_id + k), stream_object(&t.prefix_stream(t.clip)));
        moved.insert(p.r.to_owned(), *t);
    }
    move_destinations(&doc, &moved, &mut edits);
    out.extend(edits.into_iter().map(|(key, value)| (key, json!({ "value": value }))));
    out.insert(format!("obj:{post} 0 R"), stream_object("Q
"));
    Ok(Plan { update: json!({ "version": 2, "qpdf": [{ "jsonversion": 2 }, Value::Object(out)] }), treated })
}

/// Comprueba el resultado releído: mismo número de páginas y todas con el tamaño objetivo (sin giro ni cajas distintas), es decir,
/// ninguna requiere ya tratamiento.
pub fn check_output(objects: &Map<String, Value>, pages: &[String], expected: usize, target: (f64, f64), spec: &NormalizeSpec) -> Result<(), EngineError> {
    if pages.len() != expected {
        return Err(EngineError::Corrupt(Detail::new("normalizePageCount").with("expected", expected).with("found", pages.len())));
    }
    let doc = Doc { objects };
    for (n, r) in pages.iter().enumerate() {
        let page = doc.value(r).filter(|v| v.is_object()).ok_or_else(|| unreadable(n))?;
        let g = Geom::read(&doc, page).map_err(|e| bad_page(n, e))?;
        let pending = g.visible != g.media || g.plan(target, spec).map_err(|e| bad_page(n, e))?.is_some();
        if pending {
            let size = format!("{} x {}", num(g.visible.width()), num(g.visible.height()));
            return Err(EngineError::Corrupt(Detail::new("normalizeVerify").with("page", n + 1).with("size", size)));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "normalize_update_tests.rs"]
mod tests;
