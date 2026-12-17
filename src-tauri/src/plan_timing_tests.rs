//! Spec §12.8: planificar 1000 documentos en menos de 20 ms. Se mide el comando REAL (`plan_lots` de `lib.rs` = `plan_ordered`: marcar
//! los que quedan en blanco, ordenar, dividir y armar los lotes), y además con el viaje IPC (JSON de entrada y de salida), con la MEDIANA
//! de 21 repeticiones tras una de calentamiento (un pico del sistema no la mueve; un algoritmo peor sí). Cada prueba imprime lo medido:
//! `cargo test -j 4 --lib plan_timing -- --nocapture --test-threads=1` (y con `--release` para el valor de producción).
use super::*;
use std::time::{Duration, Instant};

const RUNS: usize = 21;
const BUDGET: Duration = Duration::from_millis(20);

/// Factura sintética con nombre realista (prefijo, serie y número sin ceros a la izquierda fijos), páginas variadas, alguna con
/// páginas omitidas y alguna enorme (para que el modo dividir trabaje).
fn invoice(i: u32) -> DocInfo {
    let pages = if i.is_multiple_of(50) { 260 } else { 1 + (i * 7) % 45 };
    let name = format!("Factura F{:03}-{}.pdf", i % 7, (i * 7919) % 100_000);
    let omit_pages = if i.is_multiple_of(10) { vec![1, pages] } else { Vec::new() };
    DocInfo { path: format!("C:/Facturas/2026/{name}"), name, size: u64::from(pages) * 52_000, pages: Some(pages), status: models::DocStatus::Ok, modified: 1_760_000_000 + i64::from(i), created: 0, read_only: false, piece: None, omit_pages, features: Default::default() }
}

fn docs(n: u32) -> Vec<DocInfo> {
    (0..n).map(invoice).collect()
}

fn config(split: bool, lookahead: u32) -> PlanConfig {
    PlanConfig { max_pages: Some(150), max_bytes: Some(15 * 1024 * 1024), slack_percent: 5, exceeds_ignores_slack: true, split_oversized: split, fill_lookahead: lookahead }
}

/// Mediana de `RUNS` repeticiones tras una de calentamiento.
fn median_of(mut f: impl FnMut()) -> Duration {
    f();
    let mut v: Vec<Duration> = (0..RUNS)
        .map(|_| {
            let t = Instant::now();
            f();
            t.elapsed()
        })
        .collect();
    v.sort_unstable();
    v[RUNS / 2]
}

fn median_plan(input: &[DocInfo], cfg: &PlanConfig, order: OrderKey) -> Duration {
    median_of(|| {
        let o = plan_ordered(input.to_vec(), cfg.clone(), order, false).unwrap();
        assert!(o.plan.lots.len() > 1);
        std::hint::black_box(o);
    })
}

#[test]
fn planning_a_thousand_documents_with_the_real_command_takes_under_twenty_milliseconds() {
    let input = docs(1000);
    let cases = [("natural+dividir+relleno k=20", config(true, 20), OrderKey::Natural), ("nombre", config(false, 0), OrderKey::Name), ("páginas+relleno k=5", config(false, 5), OrderKey::Pages), ("manual", config(true, 20), OrderKey::Manual)];
    for (label, cfg, order) in cases {
        let m = median_plan(&input, &cfg, order);
        eprintln!("plan 1000 docs ({label}): mediana {m:?} (perfil {})", if cfg!(debug_assertions) { "debug" } else { "release" });
        assert!(m < BUDGET, "{label}: mediana {m:?} ≥ 20 ms");
    }
}

/// El viaje IPC completo (leer 1000 documentos de JSON, planificar y escribir el plan) también cabe en 20 ms en la compilación de
/// la aplicación (release: ≈ 2 ms). En depuración serde sin optimizar se lleva ≈ 10 ms de los ≈ 15 que mide y el margen sería
/// demasiado justo para una prueba estable: allí la cota es 60 ms (detecta que algo se triplique) y se imprime lo medido.
#[test]
fn planning_a_thousand_documents_including_the_ipc_json_takes_under_twenty_milliseconds() {
    let json = serde_json::to_string(&docs(1000)).unwrap();
    let cfg = config(true, 20);
    let m = median_of(|| {
        let input: Vec<DocInfo> = serde_json::from_str(&json).unwrap();
        let out = serde_json::to_string(&plan_ordered(input, cfg.clone(), OrderKey::Natural, false).unwrap()).unwrap();
        std::hint::black_box(out);
    });
    eprintln!("plan 1000 docs con JSON de ida y vuelta ({} KB): mediana {m:?}", json.len() / 1024);
    let budget = if cfg!(debug_assertions) { BUDGET * 3 } else { BUDGET };
    assert!(m < budget, "mediana {m:?} ≥ {budget:?}");
}

/// Detecta una regresión de orden (un paso cuadrático escondido) aunque 1000 documentos sigan por debajo de 20 ms: con 8 veces más
/// documentos un plan O(n log n) tarda ≈ 10 veces más; uno cuadrático, ≈ 64. La cota (24×) deja margen al ruido.
#[test]
fn planning_time_grows_like_n_log_n_not_quadratically() {
    let cfg = config(true, 20);
    let small = median_plan(&docs(1000), &cfg, OrderKey::Natural).max(Duration::from_micros(50));
    let big = median_plan(&docs(8000), &cfg, OrderKey::Natural);
    eprintln!("plan 1000 docs {small:?}; 8000 docs {big:?}; razón {:.1}", big.as_secs_f64() / small.as_secs_f64());
    assert!(big < small * 24, "8000 docs {big:?} frente a 1000 docs {small:?}");
}
