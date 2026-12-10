//! Miniaturas y detalle del documento (spec §5.15) con PDFium y qpdf reales, sobre facturas reales del corpus
//! (si la máquina lo tiene) y PDFs de `tests/common`. Se salta sola si faltan los binarios.
mod common;

use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use vali_pdf_batcher_lib::engine::qpdf::WithRestrictions;
use vali_pdf_batcher_lib::engine::EngineError;
use vali_pdf_batcher_lib::thumbs::{document_details, thumbnail, ThumbCache, DEFAULT_LIMIT};

const PW: &str = "clave-e2e";

/// Facturas reales del corpus: `VALI_CORPUS` o `../facturacion-varios-migracion` junto al proyecto.
fn corpus() -> Vec<PathBuf> {
    let dir = std::env::var("VALI_CORPUS").map(PathBuf::from).unwrap_or_else(|_| manifest().join("..").join("..").join("facturacion-varios-migracion"));
    if !dir.is_dir() {
        return Vec::new();
    }
    vali_pdf_batcher_lib::scan::expand_paths(&[dir.to_string_lossy().into_owned()]).into_iter().map(PathBuf::from).collect()
}

fn decode(png: &[u8]) -> image::DynamicImage {
    image::load_from_memory_with_format(png, image::ImageFormat::Png).expect("PNG válido")
}

fn non_white_pixels(img: &image::DynamicImage) -> usize {
    img.to_rgb8().pixels().filter(|p| p.0.iter().any(|c| *c < 200)).count()
}

fn cache(dir: &Path) -> ThumbCache {
    ThumbCache::new(dir.join("thumbs"), DEFAULT_LIMIT)
}

fn qpdf_npages(e: &Engines, pdf: &Path, pw: Option<&str>) -> u32 {
    let pwa = pw.map(|p| format!("--password={p}"));
    let path = pdf.to_string_lossy().into_owned();
    let mut args = vec!["--show-npages"];
    if let Some(p) = &pwa {
        args.push(p);
    }
    args.push(&path);
    run_qpdf(&e.qpdf, &args).1.trim().parse().unwrap()
}

#[test]
fn renders_a_real_invoice_at_the_requested_width_and_it_is_not_blank() {
    let e = require_engines!();
    let docs = corpus();
    if docs.len() < 2 {
        eprintln!("saltada: sin corpus de facturas reales");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let c = cache(dir.path());
    let a = thumbnail(&e.reader, &c, &docs[0], 240, None).unwrap();
    let b = thumbnail(&e.reader, &c, &docs[1], 240, None).unwrap();
    let (ia, ib) = (decode(&a), decode(&b));
    assert_eq!(ia.width(), 240);
    // Una factura A4 vertical: alto ≈ 240 × 842 / 595.
    assert!((330..=350).contains(&ia.height()), "alto {}", ia.height());
    assert!(non_white_pixels(&ia) > 500, "la miniatura no debe estar en blanco");
    assert_ne!(a, b, "dos facturas distintas dan miniaturas distintas");
    assert!(ia.to_rgb8().as_raw() != ib.to_rgb8().as_raw());
    // 120 px y 900 px también salen con su ancho.
    assert_eq!(decode(&thumbnail(&e.reader, &c, &docs[0], 120, None).unwrap()).width(), 120);
    assert_eq!(decode(&thumbnail(&e.reader, &c, &docs[0], 900, None).unwrap()).width(), 900);
}

#[test]
fn a_synthetic_pdf_renders_its_text_and_the_cache_hits_the_second_time() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let pdf = write_pdf(dir.path(), "uno.pdf", 3);
    let c = cache(dir.path());
    let first = thumbnail(&e.reader, &c, &pdf, 200, None).unwrap();
    assert!(non_white_pixels(&decode(&first)) > 20, "el texto «uno.pdf p1» se dibuja");
    let started = Instant::now();
    let again = thumbnail(&e.reader, &c, &pdf, 200, None).unwrap();
    assert_eq!(first, again);
    let s = c.stats();
    assert_eq!((s.renders, s.hits, s.files), (1, 1, 1));
    assert!(started.elapsed() < Duration::from_millis(200));
    // Cambiar el archivo invalida la miniatura: ahora son 5 páginas y otro texto.
    let other = write_spec(dir.path(), "uno.pdf", &Spec::new("otro texto distinto", 5));
    let changed = thumbnail(&e.reader, &c, &other, 200, None).unwrap();
    assert_ne!(first, changed);
    assert_eq!(c.stats().renders, 2);
}

#[test]
fn an_encrypted_pdf_needs_the_password_and_its_thumbnail_is_never_written_to_disk() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let plain = write_pdf(dir.path(), "claro.pdf", 2);
    let locked = dir.path().join("cifrado.pdf");
    encrypt(&e.qpdf, &plain, &locked, PW, PW, Enc::Aes256);
    let c = cache(dir.path());
    assert!(matches!(thumbnail(&e.reader, &c, &locked, 240, None), Err(EngineError::NeedsPassword | EngineError::WrongPassword)));
    assert!(matches!(thumbnail(&e.reader, &c, &locked, 240, Some("mala")), Err(EngineError::NeedsPassword | EngineError::WrongPassword)));
    let png = thumbnail(&e.reader, &c, &locked, 240, Some(PW)).unwrap();
    assert!(non_white_pixels(&decode(&png)) > 20, "con la contraseña se ve la página 1");
    assert_eq!(c.stats().files, 0, "no se guarda nada en disco");
    assert!(!dir.path().join("thumbs").exists() || fs::read_dir(dir.path().join("thumbs")).unwrap().next().is_none());
    // Ni la contraseña ni nada derivado aparece en ningún archivo de la caché (no hay ninguno).
    let again = thumbnail(&e.reader, &c, &locked, 240, Some(PW)).unwrap();
    assert_eq!(png, again);
    assert_eq!(c.stats().renders, 2, "siempre se dibuja de nuevo");
    // Sin contraseña, después de haberla usado, sigue sin dar nada.
    assert!(thumbnail(&e.reader, &c, &locked, 240, None).is_err());
}

#[test]
fn damaged_pdfs_fail_with_a_clear_error_and_do_not_hang() {
    let e = require_engines!();
    let docs = corpus();
    let dir = tempfile::tempdir().unwrap();
    let c = cache(dir.path());
    let mut cases: Vec<(&str, PathBuf)> = Vec::new();
    let empty = dir.path().join("vacio.pdf");
    fs::write(&empty, b"").unwrap();
    cases.push(("vacío", empty));
    let junk = dir.path().join("basura.pdf");
    fs::write(&junk, b"esto no es un pdf, ni de lejos").unwrap();
    cases.push(("basura", junk));
    if let Some(real) = docs.first() {
        let cut = dir.path().join("cortada.pdf");
        let bytes = fs::read(real).unwrap();
        fs::write(&cut, &bytes[..bytes.len().min(15000) / 2]).unwrap();
        cases.push(("factura cortada", cut));
    }
    for (what, path) in cases {
        let started = Instant::now();
        let err = thumbnail(&e.reader, &c, &path, 240, None).unwrap_err();
        assert!(matches!(err, EngineError::Corrupt(_)), "{what}: {err:?}");
        assert!(started.elapsed() < Duration::from_secs(10), "{what} tardó demasiado");
        assert!(err.to_string().contains("dañado"), "{what}: {err}");
    }
    assert_eq!(c.stats().files, 0, "los errores no se guardan");
    // Y el motor sigue sirviendo después de un fallo.
    let ok = write_pdf(dir.path(), "ok.pdf", 1);
    assert!(thumbnail(&e.reader, &c, &ok, 240, None).is_ok());
    assert!(matches!(thumbnail(&e.reader, &c, &dir.path().join("no-existe.pdf"), 240, None), Err(EngineError::Io(_))));
}

#[test]
fn a_path_longer_than_260_characters_still_renders() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let mut deep = dir.path().to_path_buf();
    // El prefijo `\\?\` permite crear y abrir rutas largas (la raíz de las carpetas nuevas es corta).
    while deep.to_string_lossy().len() < 280 {
        deep.push("carpeta_con_nombre_largo_para_pasar_el_limite");
    }
    let long_dir = vali_pdf_batcher_lib::originals::long(&deep);
    fs::create_dir_all(&long_dir).unwrap();
    let pdf = deep.join("larga.pdf");
    fs::write(vali_pdf_batcher_lib::originals::long(&pdf), build_pdf(&Spec::new("ruta larga", 1))).unwrap();
    assert!(pdf.to_string_lossy().len() > 260);
    let c = cache(dir.path());
    let png = thumbnail(&e.reader, &c, &pdf, 200, None).unwrap();
    assert!(non_white_pixels(&decode(&png)) > 20);
    assert_eq!(c.stats().files, 1);
    let d = document_details(&e.reader, &pdf, None).unwrap();
    assert_eq!(d.pages, Some(1));
}

#[test]
fn details_of_a_real_invoice_match_what_qpdf_says() {
    let e = require_engines!();
    let docs = corpus();
    let Some(real) = docs.first() else {
        eprintln!("saltada: sin corpus de facturas reales");
        return;
    };
    let reader = WithRestrictions::new(&e.reader, e.qpdf.clone());
    let d = document_details(&reader, real, None).unwrap();
    assert_eq!(d.pages, Some(qpdf_npages(e, real, None)));
    assert_eq!((d.page_width_pt.map(f32::round), d.page_height_pt.map(f32::round)), (Some(595.0), Some(842.0)));
    assert_eq!(d.page_format.as_deref(), Some("A4"));
    let ver = d.pdf_version.clone().expect("versión");
    let head = fs::read(real).unwrap();
    assert!(String::from_utf8_lossy(&head[..8]).contains(&format!("%PDF-{ver}")), "{ver}");
    assert!(!d.encrypted && !d.locked && d.problem.is_none());
    assert_eq!(d.size, fs::metadata(real).unwrap().len());
    assert!(d.modified > 1_000_000_000);
}

#[test]
fn details_of_encrypted_and_damaged_pdfs() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let reader = WithRestrictions::new(&e.reader, e.qpdf.clone());
    let plain = write_pdf(dir.path(), "claro.pdf", 4);
    for (enc, label) in [(Enc::Aes256, "AES-256"), (Enc::Aes128, "AES-128"), (Enc::Rc4_128, "RC4 de 128 bits"), (Enc::Rc4_40, "RC4 de 40 bits")] {
        let locked = dir.path().join(format!("c_{enc:?}.pdf"));
        encrypt(&e.qpdf, &plain, &locked, PW, PW, enc);
        let closed = document_details(&reader, &locked, None).unwrap();
        assert!(closed.locked && closed.encrypted && closed.pages.is_none(), "{enc:?}: {closed:?}");
        assert_eq!(closed.encryption.as_deref(), Some(label), "{enc:?}");
        let open = document_details(&reader, &locked, Some(PW)).unwrap();
        assert!(!open.locked && open.encrypted, "{enc:?}");
        assert_eq!(open.pages, Some(4));
        assert_eq!(open.encryption.as_deref(), Some(label));
        let wrong = document_details(&reader, &locked, Some("mala")).unwrap();
        assert!(wrong.locked);
    }
    let broken = dir.path().join("rota.pdf");
    fs::write(&broken, b"%PDF-1.4 truncado").unwrap();
    let d = document_details(&reader, &broken, None).unwrap();
    assert!(d.problem.as_deref().is_some_and(|p| p.contains("dañado")), "{d:?}");
    assert_eq!((d.pages, d.locked, d.size), (None, false, 17));
    assert!(document_details(&reader, &dir.path().join("no-esta.pdf"), None).is_err());
}

#[test]
fn many_thumbnails_in_a_row_stay_fast_and_the_cache_is_reused() {
    let e = require_engines!();
    let docs = corpus();
    if docs.is_empty() {
        eprintln!("saltada: sin corpus de facturas reales");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let c = cache(dir.path());
    let started = Instant::now();
    let mut n = 0;
    for d in docs.iter().cycle().take(60) {
        thumbnail(&e.reader, &c, d, 240, None).unwrap();
        n += 1;
    }
    let cold = started.elapsed();
    let started = Instant::now();
    for d in docs.iter().cycle().take(60) {
        thumbnail(&e.reader, &c, d, 240, None).unwrap();
    }
    let warm = started.elapsed();
    let s = c.stats();
    eprintln!("MEDIDA: {n} miniaturas pedidas ({} PDFs distintos): frío {cold:?}, caché {warm:?}, {} archivos / {} bytes", docs.len(), s.files, s.bytes);
    assert!(s.renders as usize <= docs.len(), "cada PDF se dibuja una sola vez");
    assert!(warm < cold);
}

