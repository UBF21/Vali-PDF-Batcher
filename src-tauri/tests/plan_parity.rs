//! Paridad Rust <-> TypeScript del planificador (spec del laboratorio de ejemplos §6.1).
//!
//! `tests/fixtures/plan-parity.json` guarda >= 60 casos `{name, docs, config, expected}` calculados con `expand_splits` + `plan_lots`.
//! - `parity_fixture_matches_the_engine` (normal) LEE el archivo, recalcula cada caso con el motor y exige igualdad exacta.
//! - `regenerate_parity_fixture` (`#[ignore]`) GENERA el archivo. Solo se corre a propósito, cuando el motor cambia de forma deliberada:
//!   `PLAN_PARITY_WRITE=1 cargo test --test plan_parity regenerate_parity_fixture -- --ignored`
//!   (sin `PLAN_PARITY_WRITE=1` la prueba falla para no sobrescribir el archivo por accidente).
//!
//! La prueba de TypeScript (`planModel.parity.spec.ts`) lee el MISMO archivo: cambiar el motor sin regenerarlo y sin actualizar el
//! modelo hace fallar una de las dos. El esquema exacto va en `_schema` dentro del propio JSON.
use serde_json::{json, Value};
use std::path::PathBuf;
use vali_pdf_batcher_lib::engine::PieceInfo;
use vali_pdf_batcher_lib::models::{DocInfo, DocStatus, PlanConfig};
use vali_pdf_batcher_lib::plan::{expand_splits, plan_lots};

/// 1 MB de la aplicación (`profiles.ts`, `profileSummary.ts`): 1 048 576 bytes.
const MIB: u64 = 1_048_576;

struct Case {
    name: String,
    docs: Vec<(u32, u64)>,
    cfg: PlanConfig,
}

fn fixture_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join("plan-parity.json")
}

/// Décimas de MB a bytes enteros (6,2 MB = `mb(62)`).
fn mb(tenths: u64) -> u64 {
    tenths * MIB / 10
}

fn pcfg(p: Option<u32>, w: Option<u64>, slack: u8, ignores: bool, split: bool, k: u32) -> PlanConfig {
    PlanConfig { max_pages: p, max_bytes: w, slack_percent: slack, exceeds_ignores_slack: ignores, split_oversized: split, fill_lookahead: k }
}

fn pages_cfg(p: u32, k: u32) -> PlanConfig {
    pcfg(Some(p), None, 5, true, false, k)
}

fn split_cfg(p: Option<u32>, w: Option<u64>) -> PlanConfig {
    pcfg(p, w, 0, true, true, 0)
}

fn weight_cfg(w: u64, slack: u8, k: u32) -> PlanConfig {
    pcfg(None, Some(w), slack, true, false, k)
}

fn case(name: &str, docs: Vec<(u32, u64)>, cfg: PlanConfig) -> Case {
    Case { name: name.into(), docs, cfg }
}

/// Documentos que solo pesan por páginas (1 byte cada uno, como los de `plan.rs`).
fn by_pages(name: &str, pages: &[u32], cfg: PlanConfig) -> Case {
    case(name, pages.iter().map(|p| (*p, 1)).collect(), cfg)
}

/// Documentos de una página que pesan `tenths` décimas de MB.
fn by_weight(name: &str, tenths: &[u64], cfg: PlanConfig) -> Case {
    case(name, tenths.iter().map(|t| (1, mb(*t))).collect(), cfg)
}

fn doc_at(i: usize, pages: u32, size: u64) -> DocInfo {
    DocInfo {
        path: format!("C:/x/d{i}.pdf"),
        name: format!("d{i}.pdf"),
        size,
        pages: Some(pages),
        status: DocStatus::Ok,
        modified: 0,
        created: 0,
        read_only: false,
        piece: None,
        omit_pages: Vec::new(),
        features: Default::default(),
    }
}

fn piece_json(p: Option<PieceInfo>) -> Value {
    p.map_or(Value::Null, |p| json!({ "n": p.n, "total": p.total, "from": p.from, "to": p.to }))
}

/// Los documentos que entran al plan (tras `expand_splits` si el modo dividir está activo), con su origen en la entrada.
fn plan_docs_json(planned: &[DocInfo], input: &[DocInfo]) -> Vec<Value> {
    let origin = |d: &DocInfo| input.iter().position(|o| o.path == d.path).unwrap_or(usize::MAX);
    planned
        .iter()
        .map(|d| json!({ "pages": d.pages.unwrap_or(0), "size": d.size, "origin": origin(d), "piece": piece_json(d.piece) }))
        .collect()
}

fn ppb(x: f64) -> i64 {
    (x * 1e9).round() as i64
}

/// Lo que calcula el motor para un caso: es lo que se escribe en `expected` y lo que la prueba normal vuelve a comparar.
fn expected(docs: &[(u32, u64)], cfg: &PlanConfig) -> Value {
    let input: Vec<DocInfo> = docs.iter().enumerate().map(|(i, (p, s))| doc_at(i, *p, *s)).collect();
    let planned = if cfg.split_oversized { expand_splits(&input, cfg) } else { input.clone() };
    let plan = plan_lots(&planned, cfg).expect("config válida");
    let lots: Vec<Value> = plan
        .lots
        .iter()
        .map(|l| {
            let adv: Vec<Value> = l.advanced.iter().map(|a| json!({ "doc": a.doc, "from": a.from })).collect();
            json!({ "docs": l.docs, "pages": l.pages, "estBytes": l.est_bytes, "exceeds": l.exceeds, "advanced": adv })
        })
        .collect();
    let s = &plan.stats;
    let stats = json!({
        "lots": s.lots, "pages": s.pages, "estBytes": s.est_bytes, "exceeds": s.exceeds, "advanced": s.advanced,
        "fillPpb": ppb(s.fill), "fillBeforePpb": s.fill_before.map(ppb),
    });
    json!({ "planDocs": plan_docs_json(&planned, &input), "lots": lots, "pending": plan.pending, "stats": stats })
}

fn case_json(c: &Case) -> Value {
    let docs: Vec<Value> = c.docs.iter().map(|(p, s)| json!({ "pages": p, "size": s })).collect();
    json!({ "name": c.name, "docs": docs, "config": c.cfg, "expected": expected(&c.docs, &c.cfg) })
}

fn sequential_cases() -> Vec<Case> {
    vec![
        by_pages("spec_example_sequence", &[12, 6, 30, 22, 28, 31], pages_cfg(50, 0)),
        by_pages("oversized_document_goes_alone", &[60, 10], pages_cfg(50, 0)),
        by_pages("oversized_in_the_middle_closes_the_lot", &[20, 70, 5], pages_cfg(50, 0)),
        by_pages("a_document_that_does_not_fit_moves_to_the_next_lot", &[49, 2], pages_cfg(50, 0)),
        by_pages("exact_fill", &[25, 25, 25], pages_cfg(50, 0)),
        by_pages("scenario_paginas", &[10, 8, 9, 3, 20, 5], pages_cfg(25, 0)),
        by_pages("scenario_paginas_suggestion_cap_30", &[10, 8, 9, 3, 20, 5], pages_cfg(30, 0)),
        by_pages("scenario_ultimo", &[9, 7, 8, 6, 10, 5, 4], pages_cfg(25, 0)),
        by_pages("scenario_ultimo_suggestion_cap_20", &[9, 7, 8, 6, 10, 5, 4], pages_cfg(20, 0)),
    ]
}

fn weight_cases() -> Vec<Case> {
    let five = vec![(1, 5 * MIB), (1, 5 * MIB)];
    let between = vec![(1, mb(96))];
    let strict = pcfg(None, Some(10 * MIB), 5, false, false, 0);
    vec![
        case("weight_limit_no_slack", five.clone(), weight_cfg(10 * MIB, 0, 0)),
        case("weight_limit_with_slack", five, weight_cfg(10 * MIB, 5, 0)),
        case("between_slack_and_full_limit_does_not_exceed", between.clone(), weight_cfg(10 * MIB, 5, 0)),
        case("between_slack_and_full_limit_exceeds_when_slack_counts", between, strict),
        case("over_the_full_limit_always_exceeds", vec![(1, 10 * MIB + 1)], weight_cfg(10 * MIB, 5, 0)),
        by_weight("between_limits_document_still_goes_alone", &[10, 96, 10], weight_cfg(10 * MIB, 5, 0)),
        by_weight("scenario_peso", &[62, 41, 55, 18, 94, 27], weight_cfg(12 * MIB, 5, 0)),
        by_weight("scenario_peso_suggestion_cap_8", &[62, 41, 55, 18, 94, 27], weight_cfg(8 * MIB, 5, 0)),
    ]
}

fn lookahead_cases() -> Vec<Case> {
    let a = [30, 30, 15, 20];
    let b = [30, 30, 40, 40, 15];
    let adelantar = [30, 22, 18, 12, 25, 8, 15];
    vec![
        by_pages("lookahead_off_sequential_baseline", &a, pages_cfg(50, 0)),
        by_pages("lookahead_fills_the_gap_with_the_first_that_fits", &a, pages_cfg(50, 5)),
        by_pages("lookahead_k2_does_not_reach", &b, pages_cfg(50, 2)),
        by_pages("lookahead_k3_reaches", &b, pages_cfg(50, 3)),
        by_pages("exceeding_documents_are_never_pulled_forward", &[30, 30, 80, 15], pages_cfg(50, 5)),
        by_weight("lookahead_with_the_weight_limit", &[60, 60, 30], weight_cfg(10 * MIB, 0, 3)),
        by_pages("scenario_adelantar_k3", &adelantar, pages_cfg(50, 3)),
        by_pages("scenario_adelantar_off", &adelantar, pages_cfg(50, 0)),
        by_pages("scenario_adelantar_suggestion_cap_30", &adelantar, pages_cfg(30, 3)),
        by_pages("scenario_adelantar_cap_75", &adelantar, pages_cfg(75, 3)),
    ]
}

fn split_cases() -> Vec<Case> {
    let mixed = vec![(50, 1), (1, 20 * MIB), (51, 1)];
    vec![
        case("split_120_pages_limit_50", vec![(120, 1200)], split_cfg(Some(50), None)),
        case("split_pieces_are_balanced_101", vec![(101, 101)], split_cfg(Some(50), None)),
        case("split_by_weight_proportional_estimate", vec![(100, 30 * MIB)], split_cfg(None, Some(10 * MIB))),
        case("split_by_weight_with_slack_50", vec![(100, 30 * MIB)], pcfg(None, Some(10 * MIB), 50, true, true, 0)),
        case("split_barely_over_the_weight_limit", vec![(10, 10 * MIB + 1)], split_cfg(None, Some(10 * MIB))),
        case("split_last_piece_shares_a_lot", vec![(102, 1), (15, 1)], split_cfg(Some(50), None)),
        case("split_mixed_fits_single_page_and_oversized", mixed, split_cfg(Some(50), Some(10 * MIB))),
        by_pages("scenario_grande_split", &[12, 60, 8], pcfg(Some(25), None, 5, true, true, 0)),
        by_pages("scenario_grande_split_suggestion_b90", &[12, 90, 8], pcfg(Some(25), None, 5, true, true, 0)),
        by_pages("scenario_grande_without_split_exceeds", &[12, 60, 8], pages_cfg(25, 0)),
    ]
}

/// LCG determinista (el mismo que usan las pruebas de `plan.rs`): sin dependencias nuevas, misma serie en cualquier máquina.
fn rng(seed: u64) -> impl FnMut() -> u32 {
    let mut seed = seed;
    move || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as u32
    }
}

/// Un caso aleatorio; `i % 6` elige el modo para cubrir todos los caminos del motor.
fn random_case(i: u32, next: &mut impl FnMut() -> u32) -> Case {
    let n = 1 + next() % 12;
    let k = 1 + next() % 6;
    let slack = [0u8, 5, 10][(next() % 3) as usize];
    let p = 15 + next() % 46;
    let w = (5 + u64::from(next() % 16)) * MIB;
    let pages = |next: &mut dyn FnMut() -> u32, max: u32| -> Vec<(u32, u64)> { (0..n).map(|_| (1 + next() % max, 1)).collect() };
    let sized = |next: &mut dyn FnMut() -> u32| -> Vec<(u32, u64)> { (0..n).map(|_| (1 + next() % 30, mb(3 + u64::from(next() % 120)))).collect() };
    let (docs, cfg) = match i % 6 {
        0 => (pages(next, 80), pages_cfg(p, 0)),
        1 => (pages(next, 80), pages_cfg(p, k)),
        2 => (sized(next), pcfg(None, Some(w), slack, true, false, 0)),
        3 => (sized(next), pcfg(None, Some(w), slack, true, false, k)),
        4 => (pages(next, 200), pcfg(Some(p), None, 0, true, true, 0)),
        _ => (sized(next), pcfg(Some(p), Some(w), slack, next().is_multiple_of(2), next().is_multiple_of(2), k % 3)),
    };
    case(&format!("random_{i:02}_mode{}", i % 6), docs, cfg)
}

fn random_cases() -> Vec<Case> {
    let mut next = rng(20261217);
    (0..42).map(|i| random_case(i, &mut next)).collect()
}

fn all_cases() -> Vec<Case> {
    let mut v = sequential_cases();
    v.extend(weight_cases());
    v.extend(lookahead_cases());
    v.extend(split_cases());
    v.extend(random_cases());
    v
}

fn schema() -> Value {
    json!({
        "doc": "Paridad del planificador Rust <-> TypeScript (spec laboratorio §6.1). Generado por src-tauri/tests/plan_parity.rs; no editar a mano.",
        "regenerate": "PLAN_PARITY_WRITE=1 cargo test --test plan_parity regenerate_parity_fixture -- --ignored (en src-tauri)",
        "file": "{_schema, cases:[{name, docs:[{pages,size}], config:{maxPages,maxBytes,slackPercent,exceedsIgnoresSlack,splitOversized,fillLookahead}, expected:{planDocs:[{pages,size,origin,piece}], lots:[{docs,pages,estBytes,exceeds,advanced:[{doc,from}]}], pending:[], stats:{...}}}]}",
        "units": "size y estBytes en bytes enteros; 1 MB = 1_048_576 bytes (el de la aplicación). Un tamaño en MB del laboratorio se pasa a bytes con floor(MB*10 * 1_048_576 / 10).",
        "config": "maxPages/maxBytes pueden ser null (sin ese límite). Misma semántica que PlanConfig (camelCase). Efectivo de peso = floor(maxBytes*(100-slackPercent)/100).",
        "pipeline": "Si config.splitOversized: planDocs = expand_splits(docs, config); si no, planDocs = docs. Después plan_lots(planDocs, config). Es el orden de lib.rs (plan_ordered) sin omisiones ni orden.",
        "planDocs": "DIFERENCIA con la spec: la spec solo habla de índices de los documentos de entrada, pero con splitOversized los lotes indexan las PIEZAS. Por eso expected.planDocs lista lo que entra a plan_lots: {pages,size} de cada entrada tras expand_splits, origin = índice del documento de ENTRADA del que viene, piece = null o {n,total,from,to} (n desde 1). Sin splitOversized, planDocs == docs con origin = i y piece = null. Los tamaños de las piezas son la estimación proporcional del motor.",
        "lots": "lots[j].docs son índices en expected.planDocs (NO en docs de entrada cuando hay piezas). El número de lote es j+1 (el motor lo calcula, no se guarda). advanced[].doc es índice en planDocs y advanced[].from la posición original desde 1 entre los planificados (el 'jump' del laboratorio).",
        "pending": "Siempre [] en este archivo: los documentos del laboratorio son todos Ok con páginas > 0; el esquema {pages,size} no puede expresar pendientes/omitidas. Se conserva el campo por fidelidad con Plan.pending.",
        "stats": "Extra respecto a la spec: lots, pages, estBytes, exceeds, advanced (enteros) y fillPpb / fillBeforePpb = round(fill*1e9) (entero; fillBeforePpb es null salvo con fillLookahead>0 y maxPages). Se guardan como enteros para evitar diferencias de coma flotante en JSON.",
        "seeds": "Casos aleatorios (random_NN_modeM) con LCG propio, semilla 20261217; M = NN % 6 elige el modo (0 páginas, 1 páginas+adelantar, 2 peso, 3 peso+adelantar, 4 partir por páginas, 5 mixto).",
        "notIncluded": "No se guardan est_seconds (merge_time) ni omit_pages/pendientes: fuera del alcance del laboratorio."
    })
}

fn build_fixture() -> Value {
    let cases: Vec<Value> = all_cases().iter().map(case_json).collect();
    json!({ "_schema": schema(), "cases": cases })
}

fn read_fixture() -> Value {
    let text = std::fs::read_to_string(fixture_path()).expect("falta plan-parity.json: genéralo con PLAN_PARITY_WRITE=1 (ver la cabecera de este archivo)");
    serde_json::from_str(&text).expect("plan-parity.json inválido")
}

/// Regenera `tests/fixtures/plan-parity.json` desde el motor. `#[ignore]`: nunca corre en `cargo test` normal.
#[test]
#[ignore = "genera tests/fixtures/plan-parity.json; correr con PLAN_PARITY_WRITE=1 ... -- --ignored"]
fn regenerate_parity_fixture() {
    assert_eq!(std::env::var("PLAN_PARITY_WRITE").as_deref(), Ok("1"), "defina PLAN_PARITY_WRITE=1 para sobrescribir el archivo");
    let path = fixture_path();
    std::fs::create_dir_all(path.parent().expect("carpeta")).expect("crear fixtures");
    let mut text = serde_json::to_string_pretty(&build_fixture()).expect("serializar");
    text.push('\n');
    std::fs::write(&path, text).expect("escribir plan-parity.json");
}

#[test]
fn parity_fixture_matches_the_engine() {
    let fixture = read_fixture();
    let cases = fixture["cases"].as_array().expect("cases");
    assert!(cases.len() >= 60, "la spec exige al menos 60 casos y hay {}", cases.len());
    for c in cases {
        let name = c["name"].as_str().expect("name");
        let docs: Vec<(u32, u64)> = c["docs"].as_array().expect("docs").iter().map(|d| (d["pages"].as_u64().unwrap() as u32, d["size"].as_u64().unwrap())).collect();
        let cfg: PlanConfig = serde_json::from_value(c["config"].clone()).expect("config");
        assert_eq!(expected(&docs, &cfg), c["expected"], "caso {name}: el motor ya no coincide con plan-parity.json (regenerar y actualizar planModel.ts)");
    }
}

#[test]
fn parity_fixture_is_up_to_date_with_the_case_list() {
    assert_eq!(read_fixture(), build_fixture(), "la lista de casos cambió: regenerar plan-parity.json");
}
