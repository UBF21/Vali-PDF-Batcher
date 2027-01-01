//! Calibración del aviso de tiempo previo a unir (spec §13, «Documento enorme: advertencia de tiempo»; `merge_time.rs`). Une con qpdf y
//! PDFium reales, por el mismo camino que la aplicación (`run_merge`, verificación rápida), cuatro trabajos grandes y compara el tiempo
//! medido (mediana de 3) con `merge_time::lot_ms`. Falla si la estimación se separa de lo medido más de 3 veces en cualquier sentido (en CI, la cota inferior baja a 1/20).
//! Imprime las cifras: `cargo test -j 4 --test tiempo_union_real -- --nocapture --test-threads=1`.
//! PDFs sintéticos generados aquí; las facturas reales se COPIAN a una carpeta temporal (nunca se tocan los originales).
mod common;

use common::rawpdf::Raw;
use common::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use vali_pdf_batcher_lib::engine::{MergeInput, PdfReader};
use vali_pdf_batcher_lib::merge::LotStatus;
use vali_pdf_batcher_lib::merge_time::lot_ms;

const MAX_RATIO: f64 = 3.0;

/// Cota inferior de medido/estimado. En local también se exige que el aviso no sobre-estime más de 3 veces; en CI (`CI` la define GitHub Actions) los
/// servidores son más rápidos que la máquina de referencia de `merge_time.rs` (midieron ≈0.19) y una estimación pasada de largo solo avisa de más, así que
/// solo se tolera hasta 20 veces: un error de orden de magnitud o una unión que no hace trabajo real siguen fallando.
fn min_ratio() -> f64 {
    if std::env::var_os("CI").is_some() { 1.0 / 20.0 } else { 1.0 / MAX_RATIO }
}

/// Une `files` en un solo lote tres veces y devuelve la mediana; comprueba que el lote se selló con todas sus páginas.
fn median_merge(e: &'static Engines, files: &[PathBuf]) -> (Duration, u64, u64) {
    let inputs: Vec<MergeInput> = files.iter().map(|f| norm::input(f, e.reader.inspect(f, None).expect("analizar").pages, None)).collect();
    let pages: u64 = inputs.iter().map(|i| u64::from(i.pages)).sum();
    let bytes: u64 = inputs.iter().map(|i| i.size.unwrap_or(0)).sum();
    let mut times: Vec<Duration> = (0..3)
        .map(|_| {
            let out = tempfile::tempdir().expect("carpeta temporal");
            let t = Instant::now();
            let res = norm::merge(e, &norm::request(out.path(), inputs.clone(), None));
            let took = t.elapsed();
            assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
            assert_eq!(u64::from(res[0].pages), pages);
            took
        })
        .collect();
    times.sort_unstable();
    (times[1], pages, bytes)
}

fn check(label: &str, e: &'static Engines, files: &[PathBuf]) {
    let (took, pages, bytes) = median_merge(e, files);
    let est = Duration::from_millis(lot_ms(files.len() as u64, pages, bytes));
    let ratio = took.as_secs_f64() / est.as_secs_f64();
    eprintln!("{label}: {} archivos, {pages} págs., {:.1} MiB → medido {took:?}, estimado {est:?} (medido/estimado {ratio:.2})", files.len(), bytes as f64 / 1_048_576.0);
    assert!((min_ratio()..=MAX_RATIO).contains(&ratio), "{label}: medido {took:?} frente a estimado {est:?}");
}

/// Página Carta con una imagen gris incompresible de `side`×`side` (un escaneo pesado): ≈ side² bytes.
fn heavy_scan(dir: &Path, name: &str, side: usize) -> PathBuf {
    let mut data = vec![0u8; side * side];
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    for chunk in data.chunks_mut(8) {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        chunk.copy_from_slice(&seed.to_le_bytes()[..chunk.len()]);
    }
    let content = b"q 612 0 0 792 0 0 cm /Im0 Do Q";
    let mut raw = Raw::new();
    raw.obj(1, "<< /Type /Catalog /Pages 2 0 R >>")
        .obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
        .obj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>")
        .stream(4, "", content)
        .stream(5, &format!("/Type /XObject /Subtype /Image /Width {side} /Height {side} /ColorSpace /DeviceGray /BitsPerComponent 8"), &data);
    raw.write(dir, name, 1)
}

fn corpus() -> PathBuf {
    std::env::var_os("E2E_CORPUS").map_or_else(|| manifest().join("..").join("..").join("facturacion-varios-migracion"), PathBuf::from)
}

/// `n` copias de las facturas reales (orden de nombre, repetidas en ciclo si hay menos: el corpus de esta máquina tiene 11) en `dir`.
fn copy_invoices(dir: &Path, n: usize) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    let mut stack = vec![corpus()];
    while let Some(d) = stack.pop() {
        for p in fs::read_dir(&d).into_iter().flatten().flatten().map(|e| e.path()) {
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("pdf")) {
                found.push(p);
            }
        }
    }
    found.sort();
    found.iter().cycle().take(if found.is_empty() { 0 } else { n }).enumerate().map(|(i, src)| {
        let dst = dir.join(format!("factura_{i:04}.pdf"));
        fs::copy(src, &dst).expect("copiar la factura");
        dst
    }).collect()
}

#[test]
fn a_document_of_thousands_of_pages_takes_about_what_the_notice_estimates() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let big = write_spec(dir.path(), "enorme.pdf", &Spec::new("enorme", 3000));
    check("1 documento de 3000 páginas", e, &[big]);
}

#[test]
fn hundreds_of_small_files_take_about_what_the_notice_estimates() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let files: Vec<PathBuf> = (0..400).map(|i| write_pdf(dir.path(), &format!("d{i:03}.pdf"), 1)).collect();
    check("400 archivos de 1 página", e, &files);
}

#[test]
fn a_heavy_scan_of_more_than_a_hundred_mib_takes_about_what_the_notice_estimates() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let scan = heavy_scan(dir.path(), "escaneo.pdf", 11_000);
    check("escaneo de ≈ 115 MiB", e, &[scan]);
}

#[test]
fn real_invoices_take_about_what_the_notice_estimates() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let files = copy_invoices(dir.path(), 200);
    if files.is_empty() {
        eprintln!("saltada: no hay corpus de facturas en {}", corpus().display());
        return;
    }
    check(&format!("{} facturas reales", files.len()), e, &files);
}
