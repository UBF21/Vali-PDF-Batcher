//! Cancelación a mitad del paso con un qpdf real y mediciones de peso y tiempo de normalizar el tamaño (spec F, límites del lote 3b).
//!
//! Las mediciones son `#[ignore]` y se parametrizan con variables de entorno (ver cada prueba); la cancelación corre siempre.
mod common;

use common::norm::*;
use common::rawpdf::Raw;
use common::sizes::*;
use common::*;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use vali_pdf_batcher_lib::engine::{EngineError, PdfMerger, PdfReader};

// --------------------------------------------------------------------------------------------- cancelación

/// Carta con una imagen de gris sin comprimir y sin patrón (incompresible) de `mb` MB: qpdf tarda en reescribirla (la comprime).
fn big_doc(dir: &Path, mb: usize) -> PathBuf {
    let side = (mb * 1_000_000).isqrt();
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let data: Vec<u8> = (0..side * side)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 24) as u8
        })
        .collect();
    let mut r = Raw::new();
    r.obj(1, "<< /Type /Catalog /Pages 2 0 R >>").obj(2, "<< /Type /Pages /Kids [10 0 R] /Count 1 >>");
    r.obj(10, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 20 0 R >> >> /Contents 50 0 R >>");
    r.stream(50, "", b"q 500 0 0 500 50 100 cm /Im0 Do Q\n");
    r.stream(20, &format!("/Type /XObject /Subtype /Image /Width {side} /Height {side} /ColorSpace /DeviceGray /BitsPerComponent 8"), &data);
    r.write(dir, "grande.pdf", 1)
}

fn fingerprint(p: &Path) -> (u64, u64) {
    let bytes = std::fs::read(p).expect("leer el original");
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    (bytes.len() as u64, h.finish())
}

/// Líneas de órdenes de los qpdf en marcha (PowerShell + CIM): para comprobar que ninguno sigue con archivos de la prueba.
fn running_qpdf_commands() -> String {
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='qpdf.exe'\" | ForEach-Object { $_.CommandLine }"])
        .output()
        .expect("powershell");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn cancelling_while_a_real_qpdf_writes_a_huge_pdf_kills_it_and_leaves_nothing_behind() {
    let e = require_engines!();
    let t = tempfile::tempdir().unwrap();
    let pdf = big_doc(t.path(), 100);
    let before = fingerprint(&pdf);
    // Referencia: cuánto tarda el paso completo (si fuera instantáneo, la prueba no probaría nada).
    let reference = t.path().join("referencia.pdf");
    std::fs::copy(&pdf, &reference).unwrap();
    let t0 = Instant::now();
    assert_eq!(merger(e).normalize_pages(&reference, &a4_fit(), &AtomicBool::new(false)).expect("completo"), 1);
    let full = t0.elapsed();
    assert!(full > Duration::from_millis(300), "el paso debe durar lo bastante para poder cancelarlo ({full:?})");
    // Cancelación: un hilo vigila la carpeta y dispara el token en cuanto qpdf empieza a escribir su salida (`<pdf>.tamano`).
    let cancel = AtomicBool::new(false);
    let (dir, done) = (t.path().to_path_buf(), AtomicBool::new(false));
    let mut seen_writing = false;
    let (res, elapsed) = std::thread::scope(|s| {
        let watcher = s.spawn(|| {
            let t0 = Instant::now();
            while !done.load(Ordering::SeqCst) && t0.elapsed() < Duration::from_secs(60) {
                let writing = std::fs::read_dir(&dir).map(|d| d.flatten().any(|f| f.file_name().to_string_lossy().ends_with("grande.pdf.tamano"))).unwrap_or(false);
                if writing {
                    cancel.store(true, Ordering::SeqCst);
                    return true;
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            false
        });
        let t1 = Instant::now();
        let res = merger(e).normalize_pages(&pdf, &a4_fit(), &cancel);
        done.store(true, Ordering::SeqCst);
        seen_writing = watcher.join().unwrap();
        (res, t1.elapsed())
    });
    assert!(seen_writing, "se disparó la cancelación con qpdf escribiendo");
    assert!(matches!(res, Err(EngineError::Cancelled)), "{res:?}");
    println!("MEDIDA cancelación: paso completo {full:?}; cancelado a mitad en {elapsed:?}");
    assert!(elapsed < full, "cancelar es más rápido que terminar ({elapsed:?} vs {full:?})");
    let names: Vec<String> = std::fs::read_dir(t.path()).unwrap().flatten().map(|f| f.file_name().to_string_lossy().into_owned()).collect();
    assert!(names.iter().all(|n| !n.contains(".part") && !n.contains(".tamano") && !n.ends_with(".json") && !n.ends_with(".args")), "restos: {names:?}");
    assert_eq!(fingerprint(&pdf), before, "el original del lote no se modifica");
    let dir_name = t.path().file_name().unwrap().to_string_lossy().into_owned();
    assert!(!running_qpdf_commands().contains(&dir_name), "ningún qpdf sigue vivo con archivos de la prueba");
    // Tras cancelar, el mismo documento se puede normalizar sin problema.
    assert_eq!(merger(e).normalize_pages(&pdf, &a4_fit(), &AtomicBool::new(false)).expect("después de cancelar"), 1);
}

// --------------------------------------------------------------------------------------------- mediciones

fn env_usize(name: &str, default: usize) -> usize {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

/// Une `files` con `norm`; devuelve (bytes, páginas tratadas, tiempo).
fn timed(e: &'static Engines, dir: &Path, files: &[(PathBuf, u32)], norm: Option<vali_pdf_batcher_lib::engine::NormalizeSpec>) -> (u64, u32, Duration) {
    let inputs = files.iter().map(|(p, c)| input(p, *c, None)).collect();
    let t0 = Instant::now();
    let res = merge(e, &request(dir, inputs, norm));
    let took = t0.elapsed();
    let out = out_of(&res);
    (std::fs::metadata(&out).unwrap().len(), res[0].normalized, took)
}

fn report(label: &str, pages: usize, base: Option<(u64, Duration)>, (bytes, treated, took): (u64, u32, Duration)) {
    let extra = base.map_or(String::new(), |(b, t)| {
        let d = bytes as i64 - b as i64;
        format!(" | {:+.2} % ({d:+} B; {:.0} B por página tratada) | tiempo extra {:?}", d as f64 * 100.0 / b as f64, d as f64 / f64::from(treated.max(1)), took.saturating_sub(t))
    });
    println!("MEDIDA {label}: {pages} páginas, {bytes} B ({:.0} B/pág.), {treated} tratadas, {took:?}{extra}", bytes as f64 / pages as f64);
}

fn collect_pdfs(dir: &Path, out: &mut Vec<PathBuf>) {
    for f in std::fs::read_dir(dir).expect("carpeta del corpus").flatten() {
        let p = f.path();
        if p.is_dir() {
            collect_pdfs(&p, out);
        } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("pdf")) {
            out.push(p);
        }
    }
}

/// `VALI_CORPUS_DIR=<carpeta con PDFs reales> [VALI_CORPUS_REPEAT=<veces que se repite el conjunto>]`: COPIA los PDFs a una carpeta
/// temporal (nunca toca los originales) y mide unir sin normalizar frente a normalizar A4 y Carta «ajustar», A4 «rellenar» y A5 «ajustar»
/// (este último fuerza el tratamiento de las páginas A4 reales: con A4 de destino no se toca ninguna).
#[test]
#[ignore = "medición: necesita VALI_CORPUS_DIR"]
fn real_invoices_weight_and_time_with_and_without_normalizing() {
    let e = require_engines!();
    let src = PathBuf::from(std::env::var("VALI_CORPUS_DIR").unwrap_or_else(|_| panic!("falta VALI_CORPUS_DIR")));
    let t = tempfile::tempdir().unwrap();
    let mut found = Vec::new();
    collect_pdfs(&src, &mut found);
    found.sort();
    let repeat = env_usize("VALI_CORPUS_REPEAT", 1);
    let mut files = Vec::new();
    for r in 0..repeat {
        for (i, p) in found.iter().enumerate() {
            let copy = t.path().join(format!("{r:03}_{i:03}.pdf"));
            std::fs::copy(p, &copy).expect("copiar a la carpeta temporal");
            let pages = e.reader.inspect(&copy, None).expect("abrir la copia").pages;
            files.push((copy, pages));
        }
    }
    let pages: u32 = files.iter().map(|f| f.1).sum();
    let geometry: Vec<(f32, f32)> = files.iter().take(found.len()).flat_map(|(p, _)| e.reader.page_sizes(p, None).unwrap()).collect();
    println!("MEDIDA corpus: {} archivos x{repeat}, {pages} páginas; tamaños (pt) de un juego: {geometry:?}", found.len());
    for run in 0..3 {
        let off = timed(e, &t.path().join(format!("off{run}")), &files, None);
        report("sin normalizar", pages as usize, None, off);
        let base = Some((off.0, off.2));
        for (name, spec) in [("A4 ajustar", spec(vali_pdf_batcher_lib::engine::PageTarget::A4, false, true)), ("Carta ajustar", spec(vali_pdf_batcher_lib::engine::PageTarget::Letter, false, true)), ("A4 rellenar", spec(vali_pdf_batcher_lib::engine::PageTarget::A4, true, true)), ("A5 ajustar", spec(vali_pdf_batcher_lib::engine::PageTarget::Custom { w: 419.53, h: 595.28 }, false, true))] {
            let on = timed(e, &t.path().join(format!("{name}{run}")), &files, Some(spec));
            report(name, pages as usize, base, on);
        }
    }
    for (p, _) in &files {
        assert!(p.starts_with(t.path()), "solo se trabaja con copias");
    }
}

/// `VALI_PAGES=<n>` (por defecto 1000): un documento sintético de n páginas (una de cada dos de Carta con enlace) unido sin normalizar y
/// normalizando a A4 «ajustar». Se mide en depuración o, con `cargo test --release`, en compilación de lanzamiento.
#[test]
#[ignore = "medición: VALI_PAGES (por defecto 1000)"]
fn many_pages_time_and_weight() {
    let e = require_engines!();
    let n = env_usize("VALI_PAGES", 1000);
    let t = tempfile::tempdir().unwrap();
    let pages: Vec<PageSpec> = (0..n).map(|i| if i % 2 == 0 { PageSpec::a4().filled(1500) } else { PageSpec::letter().with_link().filled(1500) }).collect();
    let p = write(t.path(), "mil.pdf", &DocSpec::new("mil", pages));
    let files = [(p, u32::try_from(n).unwrap())];
    let profile = if cfg!(debug_assertions) { "depuración" } else { "lanzamiento (release)" };
    println!("MEDIDA perfil {profile}");
    for run in 0..3 {
        let off = timed(e, &t.path().join(format!("off{run}")), &files, None);
        let on = timed(e, &t.path().join(format!("on{run}")), &files, Some(a4_fit()));
        assert_eq!(on.1 as usize, n / 2);
        report("sin normalizar", n, None, off);
        report("A4 ajustar", n, Some((off.0, off.2)), on);
    }
}
