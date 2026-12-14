//! Páginas en blanco (spec C): detección con PDFium y complemento de rangos para omitirlas en la unión.
//!
//! La decisión es conservadora: sin objetos ni anotaciones la página es «en blanco» con certeza; si tiene contenido se mide la tinta
//! real de un dibujo a baja resolución, y lo que tenga anotaciones, campos de formulario, texto/trazados o algo de tinta se conserva
//! («casi en blanco»). Todo lo numérico es puro y se prueba sin PDFium; solo `PdfReader::page_blankness` toca el motor.
use crate::engine::{EngineError, PageBlankness, PageRange, PdfReader, Rendered};
use crate::i18n::Msg;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

/// Marco (en % del ancho y del alto) que se ignora en cada borde: sombras y bordes de escáner.
pub const MARGIN_PCT: f32 = 3.0;
/// Un píxel con luminancia menor que esto cuenta como tinta.
const INK_LUMA: u8 = 245;
/// Páginas que se piden al motor de una vez: acota la espera por llamada y el tiempo de reacción a una cancelación.
const CHUNK: u32 = 8;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sensitivity {
    Strict,
    #[default]
    Normal,
    Loose,
}

impl Sensitivity {
    /// Un texto desconocido vuelve a `Normal`.
    pub fn parse(s: &str) -> Self {
        match s {
            "strict" => Self::Strict,
            "loose" => Self::Loose,
            _ => Self::Normal,
        }
    }

    /// Umbral de tinta `τ` como proporción (0,05 % · 0,3 % · 1,0 %).
    pub fn threshold(self) -> f64 {
        match self {
            Self::Strict => 0.0005,
            Self::Normal => 0.003,
            Self::Loose => 0.01,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlankKind {
    /// Sin contenido visible: se omite por defecto.
    Blank,
    /// Casi vacía pero con anotaciones o campos de formulario: se conserva.
    AlmostAnnots,
    /// Casi vacía, con algo de tinta o de texto/trazados: se conserva.
    AlmostInk,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlankPage {
    /// Número de página (desde 1).
    pub page: u32,
    pub kind: BlankKind,
    /// Tinta medida en partes por millón (informativo).
    pub ink_ppm: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlankResult {
    pub path: String,
    pub pages: Vec<BlankPage>,
    /// Páginas del documento que se midieron.
    pub scanned: u32,
    /// Tamaño y fecha del archivo al empezar: la interfaz descarta el resultado si ya no coinciden con los del análisis.
    pub size: u64,
    pub modified: i64,
    /// Por qué no hay detección de este documento (cifrado sin clave, dañado, cambió mientras se medía…).
    #[serde(default)]
    pub error: Option<Msg>,
}

/// Proporción (0–1) de píxeles con tinta de una imagen en grises `w × h`, sin contar un marco de `margin_pct` % en cada borde.
pub fn ink_ratio(gray: &[u8], w: u32, h: u32, margin_pct: f32) -> f64 {
    let (w, h) = (w as usize, h as usize);
    if w == 0 || h == 0 || gray.len() < w * h {
        return 0.0;
    }
    let mx = ((w as f32) * margin_pct / 100.0).round() as usize;
    let my = ((h as f32) * margin_pct / 100.0).round() as usize;
    if 2 * mx >= w || 2 * my >= h {
        return 0.0;
    }
    let mut ink = 0usize;
    for y in my..h - my {
        ink += gray[y * w + mx..y * w + w - mx].iter().filter(|&&p| p < INK_LUMA).count();
    }
    ink as f64 / ((w - 2 * mx) * (h - 2 * my)) as f64
}

/// Clasificación de una página a partir de su tinta `ink` (0–1), si tiene anotaciones o campos y si tiene texto o trazados.
/// `None` = tiene contenido.
pub fn classify(ink: f64, has_annots: bool, has_vector: bool, sens: Sensitivity) -> Option<BlankKind> {
    let tau = sens.threshold();
    if ink > 3.0 * tau {
        return None;
    }
    if ink <= tau {
        return Some(if has_annots {
            BlankKind::AlmostAnnots
        } else if has_vector {
            BlankKind::AlmostInk
        } else {
            BlankKind::Blank
        });
    }
    Some(if has_annots { BlankKind::AlmostAnnots } else { BlankKind::AlmostInk })
}

/// Clasifica lo que midió el motor de una página; `None` si tiene contenido.
pub fn classify_page(m: &PageBlankness, sens: Sensitivity) -> Option<BlankPage> {
    let ink = m.gray_ink.unwrap_or(0.0);
    let kind = classify(ink, m.annots > 0 || m.form_fields > 0, m.has_vector, sens)?;
    Some(BlankPage { page: m.page, kind, ink_ppm: (ink * 1_000_000.0).round() as u32 })
}

/// Detecta las páginas en blanco (o casi) de un documento, una a una y en bloques pequeños; `on_page(hechas, total)` informa del avance
/// y `cancel` detiene el trabajo entre bloques (`Cancelled`).
pub fn detect(
    reader: &dyn PdfReader,
    path: &Path,
    password: Option<&str>,
    sens: Sensitivity,
    on_page: &mut dyn FnMut(u32, u32),
    cancel: &AtomicBool,
) -> Result<BlankResult, EngineError> {
    let total = reader.inspect(path, password)?.pages;
    let mut pages = Vec::new();
    let mut done = 0;
    while done < total {
        if cancel.load(Ordering::Relaxed) {
            return Err(EngineError::Cancelled);
        }
        let measured = reader.page_blankness(path, password, done + 1, CHUNK.min(total - done))?;
        if measured.is_empty() {
            break;
        }
        done += u32::try_from(measured.len()).unwrap_or(CHUNK);
        pages.extend(measured.iter().filter_map(|m| classify_page(m, sens)));
        on_page(done, total);
    }
    Ok(BlankResult { path: path.to_string_lossy().into_owned(), pages, scanned: done, size: 0, modified: 0, error: None })
}

fn stamp(path: &Path) -> (u64, i64) {
    let meta = std::fs::metadata(path).ok();
    let size = meta.as_ref().map_or(0, std::fs::Metadata::len);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0));
    (size, modified)
}

/// Detecta en varios documentos. Un documento que falla (cifrado sin clave, dañado…) no detiene a los demás: su resultado lleva el
/// `error`. Si el archivo cambia mientras se mide, el resultado se descarta con su aviso (la interfaz lo reintenta).
/// `on_doc(hechos, total)` se llama al terminar cada documento. Cancelar devuelve lo ya medido sin el documento en curso.
pub fn detect_many(
    reader: &dyn PdfReader,
    paths: &[String],
    passwords: &std::collections::HashMap<String, crate::engine::Secret>,
    sens: Sensitivity,
    on_doc: &mut dyn FnMut(u32, u32),
    cancel: &AtomicBool,
) -> Vec<BlankResult> {
    let total = u32::try_from(paths.len()).unwrap_or(u32::MAX);
    let mut out = Vec::with_capacity(paths.len());
    for (i, p) in paths.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let path = Path::new(p);
        let (size, modified) = stamp(path);
        let pw = passwords.get(p).map(crate::engine::Secret::expose);
        // Un archivo que otro programa tiene abierto se reintenta unos instantes antes de darlo por «en uso».
        let result = match crate::retry::open_read(path, Some(cancel), None) {
            Err(e) if crate::retry::is_transient_lock_for(&e, path) => Err(EngineError::Io(crate::engine::Detail::new("locked"))),
            _ => detect(reader, path, pw, sens, &mut |_, _| {}, cancel),
        };
        let mut r = match result {
            Ok(r) => r,
            Err(EngineError::Cancelled) => break,
            Err(e) => BlankResult { path: p.clone(), pages: Vec::new(), scanned: 0, size, modified, error: Some(e.msg()) },
        };
        r.size = size;
        r.modified = modified;
        if r.error.is_none() && stamp(path) != (size, modified) {
            r.pages.clear();
            r.error = Some(Msg::new("engine.blank.changed"));
        }
        out.push(r);
        on_doc(u32::try_from(i + 1).unwrap_or(u32::MAX), total);
    }
    out
}

/// Dibuja una página (desde 1) como PNG para la hoja de revisión. Nunca pasa por la caché de disco: sirve también para documentos
/// cifrados ya desbloqueados.
pub fn render_page(reader: &dyn PdfReader, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
    reader.render_page(path, password, page, width.clamp(crate::thumbs::MIN_WIDTH, crate::thumbs::MAX_WIDTH))
}

/// Rangos (ordenados, sin solaparse) que quedan de `from..=to` al quitar las páginas `omit`. Las omitidas fuera de ese tramo no
/// cuentan; devuelve vacío si no se omite nada de él (= «todas», que es lo que significa «sin rangos»), y un solo rango si lo
/// omitido no toca el tramo. Si TODAS se omiten no hay rangos que dar: lo decide quien llama (el documento queda «todo en blanco»).
pub fn keep_ranges(from: u32, to: u32, omit: &[u32]) -> Vec<PageRange> {
    let mut gone: Vec<u32> = omit.iter().copied().filter(|p| (from..=to).contains(p)).collect();
    gone.sort_unstable();
    gone.dedup();
    if gone.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut start = from;
    for g in gone {
        if g > start {
            out.push(PageRange { from: start, to: g - 1 });
        }
        start = g + 1;
    }
    if start <= to {
        out.push(PageRange { from: start, to });
    }
    out
}

/// Páginas de `from..=to` que NO están en `ranges` (las omitidas). Con `ranges` vacío no se omite nada.
pub fn omitted_from_ranges(from: u32, to: u32, ranges: &[PageRange]) -> Vec<u32> {
    if ranges.is_empty() {
        return Vec::new();
    }
    (from..=to).filter(|p| !ranges.iter().any(|r| (r.from..=r.to).contains(p))).collect()
}

/// Páginas «efectivas» (las que quedan tras omitir): las de `1..=pages` que no están en `omit`.
pub fn effective_count(pages: u32, omit: &[u32]) -> u32 {
    let mut gone: Vec<u32> = omit.iter().copied().filter(|p| (1..=pages).contains(p)).collect();
    gone.sort_unstable();
    gone.dedup();
    pages - u32::try_from(gone.len()).unwrap_or(pages)
}

/// Lista legible de páginas para el reporte: «2;5;7» (el separador `;` no choca con el CSV porque la celda va entre comillas).
pub fn join_pages(pages: &[u32]) -> String {
    pages.iter().map(u32::to_string).collect::<Vec<_>>().join(";")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Inspected;
    use std::sync::atomic::AtomicU32;
    use std::sync::Mutex;

    fn grey(w: u32, h: u32, v: u8) -> Vec<u8> {
        vec![v; (w * h) as usize]
    }

    #[test]
    fn a_pure_white_bitmap_has_no_ink() {
        assert_eq!(ink_ratio(&grey(100, 100, 255), 100, 100, MARGIN_PCT), 0.0);
    }

    #[test]
    fn a_line_of_ink_is_measured_over_the_area_inside_the_margin() {
        let mut g = grey(100, 100, 255);
        for x in 10..60 {
            g[50 * 100 + x] = 0; // 50 píxeles negros en una fila
        }
        // Marco de 3 px: área útil 94 × 94 = 8836.
        let t = ink_ratio(&g, 100, 100, MARGIN_PCT);
        assert!((t - 50.0 / 8836.0).abs() < 1e-12, "{t}");
    }

    #[test]
    fn ink_in_the_margin_is_ignored_as_scanner_shadow() {
        let mut g = grey(100, 100, 255);
        for x in 0..100 {
            g[x] = 0; // fila 0
            g[99 * 100 + x] = 0; // última fila
        }
        for y in 0..100 {
            g[y * 100] = 0; // columna 0
            g[y * 100 + 99] = 0; // última columna
        }
        assert_eq!(ink_ratio(&g, 100, 100, MARGIN_PCT), 0.0);
    }

    #[test]
    fn near_white_noise_is_not_ink_but_a_mid_grey_is() {
        assert_eq!(ink_ratio(&grey(80, 80, 246), 80, 80, MARGIN_PCT), 0.0);
        assert_eq!(ink_ratio(&grey(80, 80, 244), 80, 80, MARGIN_PCT), 1.0);
    }

    #[test]
    fn degenerate_bitmaps_do_not_panic() {
        assert_eq!(ink_ratio(&[], 0, 0, MARGIN_PCT), 0.0);
        assert_eq!(ink_ratio(&[0, 0], 2, 1, MARGIN_PCT), 1.0);
        assert_eq!(ink_ratio(&[0; 3], 10, 10, MARGIN_PCT), 0.0, "buffer más corto que w×h");
        assert_eq!(ink_ratio(&grey(10, 10, 0), 10, 10, 60.0), 0.0, "un marco que se come la imagen");
    }

    #[test]
    fn the_thresholds_are_half_a_thousandth_three_and_ten_per_mille() {
        assert_eq!(Sensitivity::Strict.threshold(), 0.0005);
        assert_eq!(Sensitivity::Normal.threshold(), 0.003);
        assert_eq!(Sensitivity::Loose.threshold(), 0.01);
        assert_eq!(Sensitivity::parse("loose"), Sensitivity::Loose);
        assert_eq!(Sensitivity::parse("???"), Sensitivity::Normal);
    }

    #[test]
    fn classify_covers_every_sensitivity_with_and_without_annotations() {
        use BlankKind::*;
        for (sens, tau) in [(Sensitivity::Strict, 0.0005), (Sensitivity::Normal, 0.003), (Sensitivity::Loose, 0.01)] {
            // t <= τ
            assert_eq!(classify(0.0, false, false, sens), Some(Blank), "{sens:?}");
            assert_eq!(classify(tau, false, false, sens), Some(Blank), "{sens:?} justo en el umbral");
            assert_eq!(classify(0.0, true, false, sens), Some(AlmostAnnots), "{sens:?} con anotaciones");
            assert_eq!(classify(0.0, false, true, sens), Some(AlmostInk), "{sens:?} con texto o trazados");
            assert_eq!(classify(tau, true, true, sens), Some(AlmostAnnots), "{sens:?} anotaciones ganan");
            // τ < t <= 3τ
            assert_eq!(classify(tau * 1.5, false, false, sens), Some(AlmostInk), "{sens:?}");
            assert_eq!(classify(tau * 3.0, false, false, sens), Some(AlmostInk), "{sens:?} justo en 3τ");
            assert_eq!(classify(tau * 2.0, true, false, sens), Some(AlmostAnnots), "{sens:?}");
            // t > 3τ
            assert_eq!(classify(tau * 3.001, false, false, sens), None, "{sens:?}");
            assert_eq!(classify(tau * 3.001, true, true, sens), None, "{sens:?} con contenido no se avisa");
        }
    }

    #[test]
    fn a_stricter_sensitivity_keeps_more_pages() {
        // 0,2 % de tinta: en blanco en Normal y Permisiva, pero con contenido casi en Estricta.
        let ink = 0.002;
        assert_eq!(classify(ink, false, false, Sensitivity::Normal), Some(BlankKind::Blank));
        assert_eq!(classify(ink, false, false, Sensitivity::Loose), Some(BlankKind::Blank));
        assert_eq!(classify(ink, false, false, Sensitivity::Strict), None);
    }

    #[test]
    fn keep_ranges_is_the_complement_of_the_omitted_pages() {
        let r = |v: Vec<PageRange>| v.iter().map(|x| (x.from, x.to)).collect::<Vec<_>>();
        assert_eq!(r(keep_ranges(1, 7, &[2, 5])), vec![(1, 1), (3, 4), (6, 7)]);
        assert_eq!(r(keep_ranges(1, 7, &[1])), vec![(2, 7)]);
        assert_eq!(r(keep_ranges(1, 7, &[7])), vec![(1, 6)]);
        assert_eq!(r(keep_ranges(1, 7, &[7, 1, 7, 3])), vec![(2, 2), (4, 6)], "desordenadas y repetidas");
        assert_eq!(r(keep_ranges(1, 7, &[2, 3, 4])), vec![(1, 1), (5, 7)], "consecutivas");
        assert_eq!(r(keep_ranges(1, 7, &[])), vec![]);
        assert_eq!(r(keep_ranges(1, 7, &[0, 8, 99])), vec![], "fuera del documento no cuentan");
        assert_eq!(r(keep_ranges(1, 3, &[1, 2, 3])), vec![], "todas omitidas: lo decide quien llama");
        // Una pieza del modo dividir (págs 41–80): solo cuentan las omitidas de su tramo.
        assert_eq!(r(keep_ranges(41, 80, &[2, 45, 46, 80])), vec![(41, 44), (47, 79)]);
    }

    #[test]
    fn omitted_from_ranges_is_the_inverse() {
        let ranges = keep_ranges(1, 7, &[2, 5]);
        assert_eq!(omitted_from_ranges(1, 7, &ranges), vec![2, 5]);
        assert_eq!(omitted_from_ranges(1, 7, &[]), Vec::<u32>::new());
        let piece = keep_ranges(41, 80, &[45, 46]);
        assert_eq!(omitted_from_ranges(41, 80, &piece), vec![45, 46]);
    }

    #[test]
    fn effective_count_ignores_duplicates_and_pages_outside() {
        assert_eq!(effective_count(7, &[2, 5]), 5);
        assert_eq!(effective_count(7, &[2, 2, 9, 0]), 6);
        assert_eq!(effective_count(3, &[1, 2, 3]), 0);
        assert_eq!(join_pages(&[2, 5]), "2;5");
    }

    /// Lector falso: un documento de `pages` páginas cuyas páginas «vacías» no tienen objetos; cuenta las llamadas.
    struct Fake {
        pages: u32,
        blank: Vec<u32>,
        calls: AtomicU32,
        /// Tras esta cantidad de llamadas pone el aviso de cancelación.
        cancel_after: Option<(u32, &'static AtomicBool)>,
        seen: Mutex<Vec<(u32, u32)>>,
    }
    impl PdfReader for Fake {
        fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
            Ok(Inspected { pages: self.pages })
        }
        fn page_blankness(&self, _: &Path, _: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
            let n = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
            self.seen.lock().unwrap().push((first, count));
            if let Some((k, flag)) = self.cancel_after {
                if n >= k {
                    flag.store(true, Ordering::SeqCst);
                }
            }
            Ok((first..(first + count).min(self.pages + 1))
                .map(|page| {
                    let empty = self.blank.contains(&page);
                    PageBlankness { page, object_count: u32::from(!empty), annots: 0, form_fields: 0, has_vector: !empty, gray_ink: if empty { None } else { Some(0.05) } }
                })
                .collect())
        }
    }

    fn fake(pages: u32, blank: &[u32]) -> Fake {
        Fake { pages, blank: blank.to_vec(), calls: AtomicU32::new(0), cancel_after: None, seen: Mutex::new(Vec::new()) }
    }

    #[test]
    fn detect_visits_the_pages_in_order_in_small_chunks_and_reports_progress() {
        let reader = fake(20, &[2, 5, 19]);
        let mut progress = Vec::new();
        let r = detect(&reader, Path::new("a.pdf"), None, Sensitivity::Normal, &mut |d, t| progress.push((d, t)), &AtomicBool::new(false)).unwrap();
        assert_eq!(r.pages.iter().map(|p| (p.page, p.kind)).collect::<Vec<_>>(), vec![(2, BlankKind::Blank), (5, BlankKind::Blank), (19, BlankKind::Blank)]);
        assert_eq!(r.scanned, 20);
        assert_eq!(*reader.seen.lock().unwrap(), vec![(1, 8), (9, 8), (17, 4)]);
        assert_eq!(progress, vec![(8, 20), (16, 20), (20, 20)]);
    }

    #[test]
    fn detect_stops_between_chunks_when_cancelled_and_does_not_read_more() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        FLAG.store(false, Ordering::SeqCst);
        let mut reader = fake(10_000, &[]);
        reader.cancel_after = Some((2, &FLAG));
        let err = detect(&reader, Path::new("a.pdf"), None, Sensitivity::Normal, &mut |_, _| {}, &FLAG).unwrap_err();
        assert_eq!(err, EngineError::Cancelled);
        assert_eq!(reader.calls.load(Ordering::SeqCst), 2, "tras la cancelación no se pide ningún bloque más");
    }

    #[test]
    fn detect_many_keeps_going_after_a_failing_document_and_stops_on_cancel() {
        struct Mixed;
        impl PdfReader for Mixed {
            fn inspect(&self, p: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
                if p.to_string_lossy().contains("cifrado") {
                    Err(EngineError::NeedsPassword)
                } else {
                    Ok(Inspected { pages: 2 })
                }
            }
            fn page_blankness(&self, _: &Path, _: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
                Ok((first..first + count).map(|page| PageBlankness { page, object_count: 0, annots: 0, form_fields: 0, has_vector: false, gray_ink: None }).collect())
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let paths: Vec<String> = ["a.pdf", "cifrado.pdf", "b.pdf"]
            .iter()
            .map(|n| {
                let p = dir.path().join(n);
                std::fs::write(&p, b"x").unwrap();
                p.to_string_lossy().into_owned()
            })
            .collect();
        let mut seen = Vec::new();
        let out = detect_many(&Mixed, &paths, &Default::default(), Sensitivity::Normal, &mut |d, t| seen.push((d, t)), &AtomicBool::new(false));
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].pages.len(), 2);
        assert_eq!(out[1].error.as_ref().map(|m| m.code.as_str()), Some("engine.err.needsPassword"));
        assert!(out[1].pages.is_empty());
        assert_eq!(out[2].pages.len(), 2);
        assert_eq!(seen, vec![(1, 3), (2, 3), (3, 3)]);
        let stopped = detect_many(&Mixed, &paths, &Default::default(), Sensitivity::Normal, &mut |_, _| {}, &AtomicBool::new(true));
        assert!(stopped.is_empty());
    }

    #[test]
    fn a_default_reader_without_the_capability_fails_with_a_coded_error() {
        struct Bare;
        impl PdfReader for Bare {
            fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
                Ok(Inspected { pages: 1 })
            }
        }
        let e = detect(&Bare, Path::new("a.pdf"), None, Sensitivity::Normal, &mut |_, _| {}, &AtomicBool::new(false)).unwrap_err();
        assert_eq!(e.msg().code, "engine.detail.readerNoBlank");
    }
}
