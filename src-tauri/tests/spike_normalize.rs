//! Spike N0 (normalizar el tamano de pagina): comprobacion con PDFium de lo que escribe la ruta A (qpdf JSON).
//! No es una prueba de regresion: es `#[ignore]` y necesita dos carpetas con el MISMO nombre de archivo en cada una,
//! `VALI_N0_IN` (originales) y `VALI_N0_OUT` (salida normalizada), y `VALI_N0_MODE=fit|fill`.
//! Resultados registrados en docs/spike-motor-pdf.md (seccion «Resultado del spike N0»).
use pdfium_render::prelude::*;
use std::path::{Path, PathBuf};

/// Pixeles por punto a 96 dpi.
const K: f32 = 96.0 / 72.0;
/// Diferencia de gris a partir de la cual dos pixeles se consideran distintos.
const GRAY_TOL: i32 = 96;

struct Gray {
    w: usize,
    h: usize,
    px: Vec<u8>,
}

impl Gray {
    fn white(w: usize, h: usize) -> Self {
        Self { w, h, px: vec![255; w * h] }
    }

    fn get(&self, x: i64, y: i64) -> Option<u8> {
        (x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h).then(|| self.px[y as usize * self.w + x as usize])
    }

    /// Hay en `self` un pixel parecido a `v` a menos de `r` px en cada eje.
    fn near(&self, x: i64, y: i64, v: u8, r: i64) -> bool {
        (-r..=r).any(|dy| (-r..=r).any(|dx| self.get(x + dx, y + dy).is_some_and(|o| (i32::from(o) - i32::from(v)).abs() <= GRAY_TOL)))
    }
}

fn render(page: &PdfPage, w: u32, h: u32) -> Gray {
    let bmp = page.render_with_config(&PdfRenderConfig::new().set_target_size(w as i32, h as i32)).expect("render");
    let rgb = bmp.as_image().expect("imagen").to_luma8();
    Gray { w: rgb.width() as usize, h: rgb.height() as usize, px: rgb.into_raw() }
}

fn pdfs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).expect("carpeta").filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "pdf")).collect();
    v.sort();
    v
}

/// Esquinas (en pixeles del bitmap `w`x`h`) del rectangulo de un enlace.
fn link_corners(page: &PdfPage, r: &PdfRect, w: i32, h: i32) -> [(f32, f32); 2] {
    let cfg = PdfRenderConfig::new().set_target_size(w, h);
    let pts: Vec<(f32, f32)> = [(r.left(), r.bottom()), (r.right(), r.bottom()), (r.left(), r.top()), (r.right(), r.top())]
        .iter()
        .map(|(x, y)| {
            let p = page.points_to_pixels(*x, *y, &cfg).expect("px");
            (p.0 as f32, p.1 as f32)
        })
        .collect();
    let fold = |f: fn(f32, f32) -> f32, i: usize| pts.iter().map(|p| if i == 0 { p.0 } else { p.1 }).reduce(f).unwrap_or(0.0);
    [(fold(f32::min, 0), fold(f32::min, 1)), (fold(f32::max, 0), fold(f32::max, 1))]
}

#[test]
#[ignore = "spike N0: necesita VALI_N0_IN, VALI_N0_OUT y VALI_N0_MODE"]
fn n0_render_text_and_links_match_after_normalizing() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dll = Pdfium::pdfium_platform_library_name_at_path(&manifest.join("resources"));
    let pdfium = Pdfium::new(Pdfium::bind_to_library(dll).expect("pdfium.dll"));
    let input = PathBuf::from(std::env::var("VALI_N0_IN").unwrap_or_else(|_| panic!("falta VALI_N0_IN")));
    let output = PathBuf::from(std::env::var("VALI_N0_OUT").unwrap_or_else(|_| panic!("falta VALI_N0_OUT")));
    let fill = std::env::var("VALI_N0_MODE").map(|m| m == "fill").unwrap_or(false);
    let mut failures = Vec::new();
    println!("archivo | pag | orig(pt) | salida(pt) | escala | px de tinta distintos / tinta | texto | enlaces | max desvio enlace (px)");
    for src in pdfs(&input) {
        let name = src.file_name().unwrap().to_owned();
        if !output.join(&name).is_file() {
            continue;
        }
        let (a, b) = (pdfium.load_pdf_from_file(&src, None).expect("original"), pdfium.load_pdf_from_file(&output.join(&name), None).expect("salida"));
        assert_eq!(a.pages().len(), b.pages().len(), "{name:?}: cambia el numero de paginas");
        for i in 0..a.pages().len() {
            let (pa, pb) = (a.pages().get(i).unwrap(), b.pages().get(i).unwrap());
            let (vw, vh) = (pa.width().value, pa.height().value);
            let (tw, th) = (pb.width().value, pb.height().value);
            let s = if fill { (tw / vw).max(th / vh) } else { (tw / vw).min(th / vh) };
            let (ow, oh) = ((tw * K).round() as u32, (th * K).round() as u32);
            let (cw, ch) = ((vw * s * K).round() as u32, (vh * s * K).round() as u32);
            let out = render(&pb, ow, oh);
            let orig = render(&pa, cw, ch);
            // El original, escalado y centrado, pegado sobre un lienzo blanco del tamano de la salida.
            let (offx, offy) = (((ow as i64) - (cw as i64)) / 2, ((oh as i64) - (ch as i64)) / 2);
            let mut expected = Gray::white(out.w, out.h);
            for y in 0..orig.h as i64 {
                for x in 0..orig.w as i64 {
                    let (tx, ty) = (x + offx, y + offy);
                    if tx >= 0 && ty >= 0 && (tx as usize) < expected.w && (ty as usize) < expected.h {
                        expected.px[ty as usize * expected.w + tx as usize] = orig.px[y as usize * orig.w + x as usize];
                    }
                }
            }
            let (mut ink, mut bad, mut bad2) = (0u64, 0u64, 0u64);
            let mut bbox = (i64::MAX, i64::MAX, i64::MIN, i64::MIN);
            for y in 0..out.h as i64 {
                for x in 0..out.w as i64 {
                    let (o, e) = (out.get(x, y).unwrap(), expected.get(x, y).unwrap());
                    if o < 200 || e < 200 {
                        ink += 1;
                        if !expected.near(x, y, o, 1) || !out.near(x, y, e, 1) {
                            bad += 1;
                        }
                        if !expected.near(x, y, o, 2) || !out.near(x, y, e, 2) {
                            bad2 += 1;
                            bbox = (bbox.0.min(x), bbox.1.min(y), bbox.2.max(x), bbox.3.max(y));
                        }
                    }
                }
            }
            let words = |p: &PdfPage| -> Vec<String> { p.text().map(|t| t.all()).unwrap_or_default().split_whitespace().map(str::to_owned).collect() };
            let (ta, tb) = (words(&pa), words(&pb));
            // PDFium no extrae texto de algunos originales sintéticos (p. ej. con /Rotate); entonces no hay con qué comparar.
            let same_text = ta.is_empty() || ta == tb;
            if !same_text {
                println!("   texto original {ta:?} / salida {tb:?}");
            }
            let (la, lb): (Vec<_>, Vec<_>) = (pa.links().iter().collect(), pb.links().iter().collect());
            let mut worst = 0f32;
            for (x, y) in la.iter().zip(lb.iter()) {
                let (ra, rb) = (x.rect().expect("rect"), y.rect().expect("rect"));
                let ca = link_corners(&pa, &ra, cw as i32, ch as i32);
                let cb = link_corners(&pb, &rb, ow as i32, oh as i32);
                for (p, q) in ca.iter().zip(cb.iter()) {
                    worst = worst.max((p.0 + offx as f32 - q.0).abs()).max((p.1 + offy as f32 - q.1).abs());
                }
            }
            println!("{name:?} | {} | {vw:.2}x{vh:.2} | {tw:.2}x{th:.2} | {s:.4} | {bad} (r=1) {bad2} (r=2) / {ink} | {same_text} | dif.bbox {bbox:?} | {}->{} | {worst:.2}", i + 1, la.len(), lb.len());
            if !same_text || la.len() != lb.len() || worst > 1.5 || (ink > 0 && bad * 200 > ink) {
                failures.push(format!("{name:?} pag {}", i + 1));
            }
        }
    }
    assert!(failures.is_empty(), "paginas que no cumplen: {failures:?}");
}

/// Destino de `FPDF_SaveAsCopy` en memoria (la estructura de PDFium va primero para poder convertir el puntero).
#[repr(C)]
struct Sink {
    base: FPDF_FILEWRITE,
    buf: Vec<u8>,
}

unsafe extern "C" fn write_block(this: *mut FPDF_FILEWRITE, data: *const std::os::raw::c_void, size: std::os::raw::c_ulong) -> std::os::raw::c_int {
    // SAFETY: `this` apunta al `base` de un `Sink` vivo (primer campo, `repr(C)`) y `data` a `size` bytes validos.
    let sink = unsafe { &mut *(this as *mut Sink) };
    sink.buf.extend_from_slice(unsafe { std::slice::from_raw_parts(data as *const u8, size as usize) });
    1
}

/// Ruta B: `FPDF_ImportNPagesToOne` 1x1 a A4 vertical. Escribe en `VALI_N0_OUT_B` y cuenta enlaces/anotaciones.
#[test]
#[ignore = "spike N0 ruta B: necesita VALI_N0_IN y VALI_N0_OUT_B"]
fn n0_route_b_nup_import_keeps_links_or_not() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dll = Pdfium::pdfium_platform_library_name_at_path(&manifest.join("resources"));
    let pdfium = Pdfium::new(Pdfium::bind_to_library(dll).expect("pdfium.dll"));
    let input = PathBuf::from(std::env::var("VALI_N0_IN").unwrap_or_else(|_| panic!("falta VALI_N0_IN")));
    let output = PathBuf::from(std::env::var("VALI_N0_OUT_B").unwrap_or_else(|_| panic!("falta VALI_N0_OUT_B")));
    std::fs::create_dir_all(&output).expect("carpeta de salida");
    let api = pdfium.bindings();
    println!("archivo | paginas orig->salida | tamanos de salida | enlaces orig->salida | anotaciones orig->salida | texto igual | bytes orig->salida | ms");
    for src in pdfs(&input) {
        let name = src.file_name().unwrap().to_owned();
        let started = std::time::Instant::now();
        // SAFETY: documentos y estructura de escritura viven durante las llamadas; se cierran al final.
        let bytes = unsafe {
            let doc = api.FPDF_LoadDocument(&src.to_string_lossy(), None);
            assert!(!doc.is_null(), "no abre {name:?}");
            let grid: Vec<usize> = std::env::var("VALI_N0_NUP").unwrap_or_else(|_| "1x1".into()).split('x').filter_map(|v| v.parse().ok()).collect();
            let nup = api.FPDF_ImportNPagesToOne(doc, 595.28, 841.89, grid[0], grid[1]);
            assert!(!nup.is_null(), "ImportNPagesToOne devuelve nulo en {name:?}");
            let mut sink = Sink { base: FPDF_FILEWRITE { version: 1, WriteBlock: Some(write_block) }, buf: Vec::new() };
            assert!(api.is_true(api.FPDF_SaveAsCopy(nup, &mut sink.base, 0)), "no guarda {name:?}");
            api.FPDF_CloseDocument(nup);
            api.FPDF_CloseDocument(doc);
            sink.buf
        };
        let ms = started.elapsed().as_millis();
        let dst = output.join(&name);
        std::fs::write(&dst, &bytes).expect("escribe");
        let (a, b) = (pdfium.load_pdf_from_file(&src, None).expect("original"), pdfium.load_pdf_from_file(&dst, None).expect("salida"));
        let count = |d: &PdfDocument, f: &dyn Fn(&PdfPage) -> usize| (0..d.pages().len()).map(|i| f(&d.pages().get(i).unwrap())).sum::<usize>();
        let sizes: std::collections::BTreeSet<String> = (0..b.pages().len()).map(|i| b.pages().get(i).unwrap()).map(|p| format!("{:.2}x{:.2}", p.width().value, p.height().value)).collect();
        let words = |d: &PdfDocument| -> Vec<String> { (0..d.pages().len()).flat_map(|i| d.pages().get(i).unwrap().text().map(|t| t.all()).unwrap_or_default().split_whitespace().map(str::to_owned).collect::<Vec<_>>()).collect() };
        println!(
            "{name:?} | {}->{} | {sizes:?} | {}->{} | {}->{} | {} | {}->{} | {ms}",
            a.pages().len(),
            b.pages().len(),
            count(&a, &|p| p.links().len()),
            count(&b, &|p| p.links().len()),
            count(&a, &|p| p.annotations().len()),
            count(&b, &|p| p.annotations().len()),
            words(&a) == words(&b),
            std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0),
            bytes.len()
        );
    }
}
