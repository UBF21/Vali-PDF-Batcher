//! Destinos de enlaces, marcadores y destinos con nombre al normalizar el tamaño (spec F, límites del lote 3b): TODOS los tipos
//! (`/XYZ`, `/FitH`, `/FitV`, `/FitBH`, `/FitBV`, `/FitR`, `/Fit`, `/FitB`, con `null`) hacia páginas sin giro, con giro de 90/180/270° y con
//! `CropBox`, comprobados con qpdf real contra una SEGUNDA implementación de la matriz (`common::norm::expect`) con ± 0,5 pt.
mod common;

use common::norm::*;
use common::rawpdf::{n, Raw};
use common::sizes::PageSpec;
use common::*;
use serde_json::{Map, Value};
use std::sync::atomic::AtomicBool;
use vali_pdf_batcher_lib::engine::PdfMerger;

/// Un destino de página con sus coordenadas (`None` = `null`).
#[derive(Clone, Debug)]
enum Dst {
    Fit,
    FitB,
    Xyz(Option<f64>, Option<f64>),
    FitH(Option<f64>),
    FitV(Option<f64>),
    FitBH(Option<f64>),
    FitBV(Option<f64>),
    FitR([f64; 4]),
}

fn opt(v: Option<f64>) -> String {
    v.map_or("null".to_owned(), n)
}

impl Dst {
    fn pdf(&self, page: &str) -> String {
        match self {
            Dst::Fit => format!("[{page} /Fit]"),
            Dst::FitB => format!("[{page} /FitB]"),
            Dst::Xyz(l, t) => format!("[{page} /XYZ {} {} null]", opt(*l), opt(*t)),
            Dst::FitH(t) => format!("[{page} /FitH {}]", opt(*t)),
            Dst::FitV(l) => format!("[{page} /FitV {}]", opt(*l)),
            Dst::FitBH(t) => format!("[{page} /FitBH {}]", opt(*t)),
            Dst::FitBV(l) => format!("[{page} /FitBV {}]", opt(*l)),
            Dst::FitR(r) => format!("[{page} /FitR {} {} {} {}]", n(r[0]), n(r[1]), n(r[2]), n(r[3])),
        }
    }

    fn parse(a: &[Value]) -> Dst {
        let num = |i: usize| a.get(i).and_then(Value::as_f64);
        match a[1].as_str().unwrap() {
            "/Fit" => Dst::Fit,
            "/FitB" => Dst::FitB,
            "/XYZ" => Dst::Xyz(num(2), num(3)),
            "/FitH" => Dst::FitH(num(2)),
            "/FitV" => Dst::FitV(num(2)),
            "/FitBH" => Dst::FitBH(num(2)),
            "/FitBV" => Dst::FitBV(num(2)),
            "/FitR" => Dst::FitR([num(2).unwrap(), num(3).unwrap(), num(4).unwrap(), num(5).unwrap()]),
            k => panic!("tipo de destino desconocido {k}"),
        }
    }

    /// Lo que debe salir. Una línea del destino se transforma tomando un PUNTO de ella con la segunda implementación; si el giro cruza
    /// los ejes, una línea horizontal es ahora vertical (y el tipo se intercambia).
    fn expected(&self, ex: &Expect, vis: [f64; 4]) -> Dst {
        let sw = ex.swaps();
        match self {
            Dst::Fit | Dst::FitB => self.clone(),
            Dst::Xyz(Some(l), Some(t)) => {
                let p = ex.map(*l, *t);
                Dst::Xyz(Some(p.0), Some(p.1))
            }
            Dst::Xyz(l, t) => {
                // Una sola coordenada: se lleva su punto; con ejes cruzados cambia de casilla.
                let p = ex.map(l.unwrap_or(vis[0]), t.unwrap_or(vis[1]));
                Dst::fix_axis(l.is_some(), sw, p)
            }
            Dst::FitH(t) => Self::line(*t, true, false, sw, ex, vis),
            Dst::FitBH(t) => Self::line(*t, true, true, sw, ex, vis),
            Dst::FitV(l) => Self::line(*l, false, false, sw, ex, vis),
            Dst::FitBV(l) => Self::line(*l, false, true, sw, ex, vis),
            Dst::FitR(r) => Dst::FitR(ex.rect(r)),
        }
    }

    /// `/XYZ` de una sola coordenada: sin cruce la coordenada sigue en su casilla; con cruce pasa a la otra.
    fn fix_axis(had_left: bool, swapped: bool, p: (f64, f64)) -> Dst {
        match (had_left, swapped) {
            (true, false) => Dst::Xyz(Some(p.0), None),
            (true, true) => Dst::Xyz(None, Some(p.1)),
            (false, false) => Dst::Xyz(None, Some(p.1)),
            (false, true) => Dst::Xyz(Some(p.0), None),
        }
    }

    fn line(v: Option<f64>, horizontal: bool, boxed: bool, sw: bool, ex: &Expect, vis: [f64; 4]) -> Dst {
        let new_horizontal = horizontal != sw;
        let coord = v.map(|v| {
            let p = if horizontal { ex.map(vis[0], v) } else { ex.map(v, vis[1]) };
            if new_horizontal { p.1 } else { p.0 }
        });
        match (new_horizontal, boxed) {
            (true, false) => Dst::FitH(coord),
            (true, true) => Dst::FitBH(coord),
            (false, false) => Dst::FitV(coord),
            (false, true) => Dst::FitBV(coord),
        }
    }

    /// Mismo tipo y números; devuelve la mayor desviación (`None` si el tipo difiere).
    fn deviation(&self, other: &Dst) -> Option<f64> {
        if std::mem::discriminant(self) != std::mem::discriminant(other) {
            return None;
        }
        let (a, b) = (self.numbers(), other.numbers());
        Some(a.iter().zip(&b).map(|(x, y)| match (x, y) { (Some(x), Some(y)) => (x - y).abs(), (None, None) => 0.0, _ => 1e9 }).fold(0.0, f64::max))
    }

    fn numbers(&self) -> Vec<Option<f64>> {
        match self {
            Dst::Fit | Dst::FitB => vec![],
            Dst::Xyz(l, t) => vec![*l, *t],
            Dst::FitH(v) | Dst::FitV(v) | Dst::FitBH(v) | Dst::FitBV(v) => vec![*v],
            Dst::FitR(r) => r.iter().map(|v| Some(*v)).collect(),
        }
    }
}

/// Páginas: Carta sin giro, A4 con `/Rotate 90`, recortada con `/Rotate 270`, A4 que ya cumple, Carta con `/Rotate 180`.
fn pages() -> Vec<PageSpec> {
    vec![
        PageSpec::letter(),
        PageSpec::a4().rotated(90),
        PageSpec::new(420.0, 595.0).cropped([20.0, 30.0, 400.0, 570.0]).rotated(270),
        PageSpec::a4(),
        PageSpec::letter().rotated(180),
    ]
}

fn cases(vis: [f64; 4]) -> Vec<Dst> {
    let (l, t, r) = (vis[0] + 50.0, vis[3] - 40.0, [vis[0] + 30.0, vis[1] + 40.0, vis[0] + 200.0, vis[1] + 300.0]);
    vec![
        Dst::Xyz(Some(l), Some(t)), Dst::Xyz(None, Some(t)), Dst::Xyz(Some(l), None), Dst::FitH(Some(t)), Dst::FitH(None), Dst::FitV(Some(l)),
        Dst::FitBH(Some(t)), Dst::FitBV(Some(l)), Dst::FitR(r), Dst::Fit, Dst::FitB,
    ]
}

const PAGE0: usize = 10;

fn pref(i: usize) -> String {
    format!("{} 0 R", PAGE0 + i)
}

/// El PDF: 5 páginas; la primera lleva un enlace por (página destino, caso) —los impares con `/A` GoTo—, el catálogo tiene `/Dests`,
/// `/Names /Dests` y marcadores con destinos de varios tipos.
fn build_doc() -> Raw {
    let ps = pages();
    let mut raw = Raw::new();
    raw.obj(1, "<< /Type /Catalog /Pages 2 0 R /Outlines 200 0 R /Dests 300 0 R /Names << /Dests 301 0 R >> >>");
    let kids: Vec<String> = (0..ps.len()).map(pref).collect();
    raw.obj(2, &format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), ps.len()));
    raw.obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    let mut links = Vec::new();
    for (ti, p) in ps.iter().enumerate() {
        for (ci, d) in cases(p.visible()).iter().enumerate() {
            let id = 100 + links.len();
            let dest = d.pdf(&pref(ti));
            let action = if ci % 2 == 1 { format!("/A << /S /GoTo /D {dest} >>") } else { format!("/Dest {dest}") };
            raw.obj(id, &format!("<< /Type /Annot /Subtype /Link /Rect [20 {} 60 {}] /Border [0 0 0] /Contents (t{ti}c{ci}) {action} >>", 20 + links.len() * 3, 30 + links.len() * 3));
            links.push(format!("{id} 0 R"));
        }
    }
    for (i, p) in ps.iter().enumerate() {
        let [x0, y0, x1, y1] = p.visible();
        let annots = if i == 0 { format!(" /Annots [{}]", links.join(" ")) } else { String::new() };
        let crop = p.crop.map_or(String::new(), |c| format!(" /CropBox [{} {} {} {}]", n(c[0]), n(c[1]), n(c[2]), n(c[3])));
        raw.obj(PAGE0 + i, &format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}]{crop} /Rotate {} /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R{annots} >>", n(p.w), n(p.h), p.rotate, 40 + i));
        let body = format!("q 4 w {} {} {} {} re S Q\n", n(x0 + 2.0), n(y0 + 2.0), n(x1 - x0 - 4.0), n(y1 - y0 - 4.0));
        raw.stream(40 + i, "", body.as_bytes());
    }
    named_and_outlines(&mut raw, &ps);
    raw
}

const OUTLINE_ITEMS: [(usize, usize); 6] = [(0, 0), (1, 3), (2, 5), (2, 8), (4, 6), (4, 7)];

fn named_and_outlines(raw: &mut Raw, ps: &[PageSpec]) {
    let c = |i: usize, k: usize| cases(ps[i].visible())[k].pdf(&pref(i));
    raw.obj(300, &format!("<< /nmA {} /nmB {} /nmC {} >>", c(1, 3), c(2, 1), c(0, 5)));
    raw.obj(301, &format!("<< /Names [(nmD) {} (nmE) << /D {} >> (nmF) {}] >>", c(2, 8), c(4, 6), c(1, 2)));
    let total = OUTLINE_ITEMS.len();
    raw.obj(200, &format!("<< /Type /Outlines /First 201 0 R /Last {} 0 R /Count {total} >>", 200 + total));
    for (k, (pi, ci)) in OUTLINE_ITEMS.iter().enumerate() {
        let prev = if k > 0 { format!(" /Prev {} 0 R", 200 + k) } else { String::new() };
        let next = if k + 1 < total { format!(" /Next {} 0 R", 202 + k) } else { String::new() };
        let dest = c(*pi, *ci);
        let action = if k % 2 == 1 { format!("/A << /S /GoTo /D {dest} >>") } else { format!("/Dest {dest}") };
        raw.obj(201 + k, &format!("<< /Title (m{pi}c{ci}) /Parent 200 0 R {action}{prev}{next} >>"));
    }
}

fn deref<'a>(objs: &'a Map<String, Value>, v: &'a Value) -> &'a Value {
    match v.as_str().and_then(|r| objs.get(&format!("obj:{r}"))) {
        Some(o) if o.get("value").is_some() => &o["value"],
        _ => v,
    }
}

struct Check<'a> {
    refs: Vec<String>,
    specs: Vec<PageSpec>,
    exps: Vec<Option<Expect>>,
    objs: &'a Map<String, Value>,
    worst: f64,
    count: usize,
}

impl Check<'_> {
    /// Comprueba que `arr` (salida) es el destino esperado del caso `ci` hacia la página `pi`.
    fn dest(&mut self, what: &str, arr: &Value, pi: usize, ci: usize) {
        let a = deref(self.objs, arr).as_array().unwrap_or_else(|| panic!("{what}: {arr} no es un destino"));
        assert_eq!(a[0].as_str(), Some(self.refs[pi].as_str()), "{what}: página destino");
        let vis = self.specs[pi].visible();
        let orig = cases(vis)[ci].clone();
        let want = self.exps[pi].as_ref().map_or(orig.clone(), |e| orig.expected(e, vis));
        let got = Dst::parse(a);
        let dev = want.deviation(&got).unwrap_or_else(|| panic!("{what}: se esperaba {want:?} y salió {got:?}"));
        assert!(dev <= 0.5, "{what}: {got:?} vs {want:?} (desvío {dev})");
        self.worst = self.worst.max(dev);
        self.count += 1;
    }
}

fn dest_of(v: &Value) -> Value {
    if v.get("/Dest").is_some() { v["/Dest"].clone() } else { v["/A"]["/D"].clone() }
}

#[test]
fn every_destination_type_follows_the_matrix_of_its_page_in_links_names_and_bookmarks() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let pdf = build_doc().write(t.path(), "destinos.pdf", 1);
    let treated = merger(e).normalize_pages(&pdf, &a4_fit(), &AtomicBool::new(false)).expect("normalizar");
    let specs = pages();
    let exps: Vec<Option<Expect>> = specs.iter().map(|p| expect(p, A4, false, true)).collect();
    assert_eq!(treated, 4, "la A4 ya cumplía");
    assert_eq!(treated as usize, exps.iter().flatten().count());
    no_leftovers(t.path());
    let objs = objects(e, &pdf, None);
    let mut c = Check { refs: page_refs(&objs), specs, exps, objs: &objs, worst: 0.0, count: 0 };
    for (_, v) in annots(&objs, &c.refs[0].clone()) {
        let tag = v["/Contents"].as_str().unwrap().trim_start_matches("u:").to_owned();
        let (pi, ci) = tag.trim_start_matches('t').split_once('c').map(|(a, b)| (a.parse().unwrap(), b.parse().unwrap())).unwrap();
        c.dest(&tag, &dest_of(&v), pi, ci);
    }
    assert_eq!(c.count, 55, "5 páginas x 11 casos");
    named(&mut c);
    outlines(&mut c);
    println!("MEDIDA destinos comprobados {} (55 enlaces + 6 con nombre + 6 marcadores), desvío máximo {:.4} pt", c.count, c.worst);
}

fn named(c: &mut Check) {
    let root = c.objs.values().find(|o| o["value"]["/Type"] == "/Catalog").unwrap()["value"].clone();
    let dests = deref(c.objs, &root["/Dests"]).clone();
    c.dest("nmA", &dests["/nmA"], 1, 3);
    c.dest("nmB", &dests["/nmB"], 2, 1);
    c.dest("nmC", &dests["/nmC"], 0, 5);
    let names = deref(c.objs, &root["/Names"]).clone();
    let tree = deref(c.objs, &names["/Dests"]).clone();
    let list = tree["/Names"].as_array().expect("árbol de nombres");
    // `u:nmD`, destino, `u:nmE`, `{/D: destino}`, `u:nmF`, destino.
    c.dest("nmD", &list[1], 2, 8);
    c.dest("nmE", &deref(c.objs, &list[3])["/D"], 4, 6);
    c.dest("nmF", &list[5], 1, 2);
}

fn outlines(c: &mut Check) {
    for (pi, ci) in OUTLINE_ITEMS {
        let title = format!("m{pi}c{ci}");
        let item = c.objs.values().map(|o| &o["value"]).find(|v| v["/Title"].as_str().is_some_and(|t| t.ends_with(&title))).unwrap_or_else(|| panic!("falta el marcador {title}"));
        let d = dest_of(item);
        c.dest(&title, &d, pi, ci);
    }
}
