//! Dibujo con PDFium y medidas de color para las pruebas de normalización: dónde cae cada marca de color de una página.
#![allow(dead_code)]
use super::Engines;
use std::path::Path;

/// La página `page` (desde 1) dibujada a 1 px por pt (`width_pt` píxeles de ancho), en RGB.
pub fn rgb(e: &Engines, pdf: &Path, page: u32, width_pt: f64) -> image::RgbImage {
    use vali_pdf_batcher_lib::engine::PdfReader;
    let png = e.reader.render_page(pdf, None, page, width_pt.round() as u32).expect("dibujar la página");
    image::load_from_memory_with_format(&png.png, image::ImageFormat::Png).expect("PNG").to_rgb8()
}

/// Caja (`[izq, arriba, der, abajo]` en píxeles, bordes inclusivos) de los píxeles a menos de `tol` de `color` en cada canal.
pub fn color_bbox(img: &image::RgbImage, color: [u8; 3], tol: i32) -> Option<[f64; 4]> {
    let (mut l, mut t, mut r, mut b) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, px) in img.enumerate_pixels() {
        if px.0.iter().zip(color).all(|(a, c)| (i32::from(*a) - i32::from(c)).abs() <= tol) {
            (l, t, r, b) = (l.min(x), t.min(y), r.max(x), b.max(y));
        }
    }
    (l != u32::MAX).then_some([f64::from(l), f64::from(t), f64::from(r) + 1.0, f64::from(b) + 1.0])
}

/// Desviación máxima (px) entre dos cajas.
pub fn box_gap(a: [f64; 4], b: [f64; 4]) -> f64 {
    a.iter().zip(b).map(|(x, y)| (x - y).abs()).fold(0.0, f64::max)
}
