//! Ayudas de las pruebas reales de normalización de tamaño (spec F): ejecutar la unión con qpdf+PDFium, leer la geometría de la salida con
//! `qpdf --json` y calcular lo esperado con una SEGUNDA implementación de la matriz (trigonometría y esquinas, no las tablas de `normalize.rs`).
#![allow(dead_code)]
use super::sizes::PageSpec;
use super::{run_qpdf, Engines};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use vali_pdf_batcher_lib::engine::qpdf::QpdfMerger;
use vali_pdf_batcher_lib::engine::{FitMode, MergeInput, NormalizeSpec, PageTarget, PdfReader};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, MergeRequest, OriginalsMode};

pub const A4: (f64, f64) = (595.28, 841.89);

/// Un fusionador con PDFium de segundo motor, como el de la aplicación.
pub fn merger(e: &'static Engines) -> QpdfMerger {
    let reader: Arc<dyn PdfReader> = Arc::new(&e.reader);
    QpdfMerger::new(e.qpdf.clone()).with_reader(reader)
}

pub fn input(path: &Path, pages: u32, password: Option<&str>) -> MergeInput {
    let m = std::fs::metadata(path).expect("metadatos");
    let modified = m.modified().expect("fecha").duration_since(std::time::UNIX_EPOCH).expect("época").as_secs() as i64;
    MergeInput { path: path.into(), password: password.map(Into::into), pages, size: Some(m.len()), modified: Some(modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

pub fn request(dest: &Path, inputs: Vec<MergeInput>, normalize: Option<NormalizeSpec>) -> MergeRequest {
    let mut r = MergeRequest {
        lots: vec![LotJob { n: 1, inputs, first: "a".into(), last: "z".into(), folder: String::new() }],
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    };
    r.post.normalize = normalize;
    r
}

pub fn spec(target: PageTarget, fill: bool, keep: bool) -> NormalizeSpec {
    NormalizeSpec { target, mode: if fill { FitMode::Fill } else { FitMode::Fit }, keep_orientation: keep }
}

pub fn a4_fit() -> NormalizeSpec {
    spec(PageTarget::A4, false, true)
}

pub fn merge(e: &'static Engines, req: &MergeRequest) -> Vec<LotResult> {
    run_merge(req, &merger(e), &AtomicBool::new(false), &mut |_| {})
}

pub fn out_of(res: &[LotResult]) -> PathBuf {
    PathBuf::from(res[0].output.clone().unwrap_or_else(|| panic!("el lote no se selló: {res:?}")))
}

/// Ni `.part`, ni JSON de trabajo, ni los marcados de qpdf (`.tamano`) quedan en la carpeta.
pub fn no_leftovers(dir: &Path) {
    let names: Vec<String> = std::fs::read_dir(dir).expect("carpeta").flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect();
    assert!(names.iter().all(|n| !n.contains(".part") && !n.ends_with(".json") && !n.ends_with(".tamano") && !n.ends_with(".args")), "restos: {names:?}");
}

/// Objetos del PDF según qpdf (con la clave si el archivo va cifrado).
pub fn objects(e: &Engines, pdf: &Path, password: Option<&str>) -> Map<String, Value> {
    let pw = password.map(|p| format!("--password={p}"));
    let path = pdf.to_string_lossy().into_owned();
    let mut args: Vec<&str> = vec!["--json=2", "--json-key=qpdf"];
    if let Some(p) = &pw {
        args.push(p);
    }
    args.push(&path);
    let (code, text) = run_qpdf(&e.qpdf, &args);
    assert!(code == 0 || code == 3, "qpdf --json falló: {text}");
    let v: Value = serde_json::from_str(&text).expect("JSON de qpdf");
    v["qpdf"][1].as_object().cloned().expect("objetos")
}

fn deref<'a>(objs: &'a Map<String, Value>, v: &'a Value) -> &'a Value {
    match v.as_str().and_then(|r| objs.get(&format!("obj:{r}"))) {
        Some(o) if o.get("value").is_some() => &o["value"],
        _ => v,
    }
}

/// Valor heredable de una página (subiendo por `/Parent`).
pub fn inherited<'a>(objs: &'a Map<String, Value>, page: &'a Value, key: &str) -> Option<&'a Value> {
    let mut cur = page;
    for _ in 0..32 {
        if let Some(v) = cur.get(key) {
            return Some(deref(objs, v));
        }
        cur = deref(objs, cur.get("/Parent")?);
    }
    None
}

fn nums(v: &Value) -> Vec<f64> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default()
}

/// Lo que la salida dice de una página.
#[derive(Debug, Clone)]
pub struct Geo {
    pub media: Vec<f64>,
    pub crop: Option<Vec<f64>>,
    pub rotate: i64,
    pub user_unit: Option<f64>,
    pub has_contents: bool,
}

impl Geo {
    /// Tamaño visible en pt tras `CropBox`, `/Rotate` y `UserUnit`.
    pub fn shown(&self) -> (f64, f64) {
        let b = self.crop.as_ref().unwrap_or(&self.media);
        let (w, h) = ((b[2] - b[0]).abs(), (b[3] - b[1]).abs());
        let u = self.user_unit.unwrap_or(1.0);
        if self.rotate.rem_euclid(180) == 90 {
            (h * u, w * u)
        } else {
            (w * u, h * u)
        }
    }
}

pub fn geoms(objs: &Map<String, Value>) -> Vec<Geo> {
    super::page_refs(objs)
        .iter()
        .map(|r| {
            let page = &objs[&format!("obj:{r}")]["value"];
            Geo {
                media: inherited(objs, page, "/MediaBox").map(nums).expect("MediaBox"),
                crop: inherited(objs, page, "/CropBox").map(nums),
                rotate: inherited(objs, page, "/Rotate").and_then(Value::as_i64).unwrap_or(0),
                user_unit: page.get("/UserUnit").and_then(Value::as_f64),
                has_contents: page.get("/Contents").is_some(),
            }
        })
        .collect()
}

/// Las anotaciones de la página `r` (resolviendo `/Annots` directo o indirecto): `(referencia, valor)`.
pub fn annots(objs: &Map<String, Value>, r: &str) -> Vec<(String, Value)> {
    let page = &objs[&format!("obj:{r}")]["value"];
    let list = page.get("/Annots").map(|a| deref(objs, a).clone()).unwrap_or(Value::Null);
    list.as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str()).map(|k| (k.to_owned(), objs[&format!("obj:{k}")]["value"].clone())).collect())
        .unwrap_or_default()
}

pub fn rect_of(v: &Value) -> Vec<f64> {
    nums(&v["/Rect"])
}

/// Segunda implementación de la transformación de una página de especificación `p` a un objetivo en vertical `target`: giro horario por
/// trigonometría, esquinas, escala y centrado. `None` = ya cumple (no se toca).
pub struct Expect {
    pub media: (f64, f64),
    k: f64,
    theta: f64,
    off: (f64, f64),
    x0: f64,
    y0: f64,
    min: (f64, f64),
}

impl Expect {
    /// El giro incorporado cruza los ejes (90° o 270°).
    pub fn swaps(&self) -> bool {
        self.theta.sin().round() != 0.0
    }

    /// Escala total (incluye `UserUnit`) y desplazamiento del centrado `(dx, dy)` en la página nueva (y hacia arriba; por la simetría
    /// del centrado es también el margen superior).
    pub fn scale_and_offset(&self) -> (f64, (f64, f64)) {
        (self.k, self.off)
    }

    /// Imagen de un punto del espacio de usuario original en la página nueva.
    pub fn map(&self, x: f64, y: f64) -> (f64, f64) {
        let (rx, ry) = (x - self.x0, y - self.y0);
        let (c, s) = (self.theta.cos().round(), self.theta.sin().round());
        let (px, py) = (rx * c + ry * s - self.min.0, -rx * s + ry * c - self.min.1);
        (px * self.k + self.off.0, py * self.k + self.off.1)
    }

    /// Caja que contiene la imagen de la caja `r` (`[x0 y0 x1 y1]`).
    pub fn rect(&self, r: &[f64]) -> [f64; 4] {
        let pts = [self.map(r[0], r[1]), self.map(r[2], r[1]), self.map(r[0], r[3]), self.map(r[2], r[3])];
        let xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
        let ys: Vec<f64> = pts.iter().map(|p| p.1).collect();
        [xs.iter().cloned().fold(f64::MAX, f64::min), ys.iter().cloned().fold(f64::MAX, f64::min), xs.iter().cloned().fold(f64::MIN, f64::max), ys.iter().cloned().fold(f64::MIN, f64::max)]
    }
}

pub fn expect(p: &PageSpec, target: (f64, f64), fill: bool, keep: bool) -> Option<Expect> {
    let [x0, y0, x1, y1] = p.visible();
    let (w, h) = (x1 - x0, y1 - y0);
    let u = p.user_unit.unwrap_or(1.0);
    let rotated = p.rotate.rem_euclid(180) == 90;
    let shown_landscape = if rotated { h > w } else { w > h };
    let mut theta_deg = p.rotate.rem_euclid(360);
    if !keep && shown_landscape {
        theta_deg = (theta_deg + 90) % 360;
    }
    let theta = f64::from(theta_deg).to_radians();
    let (c, s) = (theta.cos().round(), theta.sin().round());
    let corners = [(0.0, 0.0), (w, 0.0), (0.0, h), (w, h)].map(|(x, y)| (x * c + y * s, -x * s + y * c));
    let min = (corners.iter().map(|p| p.0).fold(f64::MAX, f64::min), corners.iter().map(|p| p.1).fold(f64::MAX, f64::min));
    let max = (corners.iter().map(|p| p.0).fold(f64::MIN, f64::max), corners.iter().map(|p| p.1).fold(f64::MIN, f64::max));
    let (dw, dh) = ((max.0 - min.0) * u, (max.1 - min.1) * u);
    let portrait = (target.0.min(target.1), target.0.max(target.1));
    let (tw, th) = if keep && dw > dh { (portrait.1, portrait.0) } else { portrait };
    let sc = if fill { (tw / dw).max(th / dh) } else { (tw / dw).min(th / dh) };
    let complies = theta_deg == 0 && (u - 1.0).abs() < 1e-9 && (sc - 1.0).abs() < 0.005 && (dw - tw).abs() < 1.0 && (dh - th).abs() < 1.0 && p.crop.is_none();
    if complies {
        return None;
    }
    let off = ((tw - dw * sc) / 2.0, (th - dh * sc) / 2.0);
    Some(Expect { media: (tw, th), k: sc * u, theta, off, x0, y0, min })
}

/// Caja de tinta (píxeles, `[izq, arriba, der, abajo]`) de la página `page` (desde 1) dibujada a 1 px por pt; `None` si está en blanco.
pub fn ink_bbox(e: &Engines, pdf: &Path, password: Option<&str>, page: u32, width_pt: f64) -> Option<[u32; 4]> {
    let png = e.reader.render_page(pdf, password, page, width_pt.round() as u32).expect("dibujar la página");
    let img = image::load_from_memory_with_format(&png.png, image::ImageFormat::Png).expect("PNG").to_luma8();
    let (mut l, mut t, mut r, mut b) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, px) in img.enumerate_pixels() {
        if px.0[0] < 128 {
            (l, t, r, b) = (l.min(x), t.min(y), r.max(x), b.max(y));
        }
    }
    (l != u32::MAX).then_some([l, t, r, b])
}

/// Píxeles oscuros (< 128) de una fila o columna de la página dibujada, sobre el total de esa fila o columna.
pub fn dark_share(e: &Engines, pdf: &Path, page: u32, width_pt: f64, row: Option<u32>, col: Option<u32>) -> f64 {
    let png = e.reader.render_page(pdf, None, page, width_pt.round() as u32).expect("dibujar la página");
    let img = image::load_from_memory_with_format(&png.png, image::ImageFormat::Png).expect("PNG").to_luma8();
    let cells: Vec<u8> = match (row, col) {
        (Some(r), _) => (0..img.width()).map(|x| img.get_pixel(x, r).0[0]).collect(),
        (_, Some(c)) => (0..img.height()).map(|y| img.get_pixel(c, y).0[0]).collect(),
        _ => Vec::new(),
    };
    cells.iter().filter(|v| **v < 128).count() as f64 / cells.len().max(1) as f64
}
