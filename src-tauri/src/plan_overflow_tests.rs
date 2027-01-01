//! Valores forjados por IPC cerca de `u32::MAX` / `u64::MAX`: el plan no desborda (ni entra en pánico en depuración).
use crate::models::{DocInfo, DocStatus, PlanConfig};
use crate::plan::plan_lots;

fn doc(name: &str, pages: u32, size: u64) -> DocInfo {
    DocInfo {
        path: name.into(),
        name: name.into(),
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

fn cfg(max_pages: Option<u32>, max_bytes: Option<u64>) -> PlanConfig {
    PlanConfig { max_pages, max_bytes, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 }
}

#[test]
fn el_total_de_paginas_forjado_se_satura_en_vez_de_desbordar() {
    let docs = [doc("a.pdf", u32::MAX, 1), doc("b.pdf", u32::MAX, 1)];
    let plan = plan_lots(&docs, &cfg(Some(1000), None)).unwrap();
    assert_eq!(plan.lots.len(), 2, "cada uno excede por sí solo");
    assert_eq!(plan.stats.pages, u32::MAX, "2 x u32::MAX se satura al tope del tipo");
    assert_eq!(plan.stats.low, 0);
    assert!(plan.stats.fill.is_finite() && plan.stats.fill > 1.0);
}

#[test]
fn el_peso_forjado_no_desborda_ni_en_el_lote_ni_en_el_total() {
    let docs = [doc("a.pdf", 1, u64::MAX), doc("b.pdf", 1, u64::MAX)];
    let plan = plan_lots(&docs, &cfg(None, Some(1000))).unwrap();
    assert_eq!(plan.stats.est_bytes, u64::MAX);
    assert_eq!(plan.lots.len(), 2);
}

#[test]
fn dos_documentos_que_juntos_desbordan_el_u32_no_comparten_lote() {
    let docs = [doc("a.pdf", 2_000_000_000, 1), doc("b.pdf", 2_500_000_000, 1)];
    let plan = plan_lots(&docs, &cfg(Some(1_000_000), None)).unwrap();
    assert_eq!(plan.lots.len(), 2);
}
