//! Los PDFs de práctica de la bienvenida, con los motores reales: deben cubrir el flujo completo
//! (lotes, uno cifrado que pide contraseña y uno dañado que queda pendiente).
mod common;

use std::collections::BTreeMap;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::models::{DocStatus, PlanConfig};
use vali_pdf_batcher_lib::plan::plan_lots;
use vali_pdf_batcher_lib::sample;

const CFG: PlanConfig = PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };

fn analyze(e: &common::Engines, set: &sample::SampleSet, password: Option<&str>) -> BTreeMap<String, DocStatus> {
    set.paths
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap_or(p).to_string();
            let pw = if name == set.encrypted { password } else { None };
            (name, inspect_one(&e.reader, p, pw).status)
        })
        .collect()
}

#[test]
fn the_sample_set_covers_ok_encrypted_and_damaged_documents() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let set = sample::create(dir.path(), &e.qpdf).unwrap();

    let without = analyze(e, &set, None);
    assert_eq!(without[&set.encrypted], DocStatus::NeedsPassword);
    assert_eq!(without[&set.damaged], DocStatus::Corrupt);
    assert_eq!(without.values().filter(|s| **s == DocStatus::Ok).count(), 3, "{without:?}");

    let with = analyze(e, &set, Some(&set.password));
    assert_eq!(with[&set.encrypted], DocStatus::Ok, "la contraseña mostrada en pantalla abre el cifrado");
}

#[test]
fn the_sample_set_plans_into_more_than_one_lot_once_unlocked() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let set = sample::create(dir.path(), &e.qpdf).unwrap();
    let docs: Vec<_> = set
        .paths
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap_or(p);
            inspect_one(&e.reader, p, (name == set.encrypted).then_some(set.password.as_str()))
        })
        .collect();
    let plan = plan_lots(&docs, &CFG).unwrap();
    assert!(plan.lots.len() >= 2, "la práctica debe mostrar cortes entre lotes: {plan:?}");
    assert_eq!(plan.pending.len(), 1, "solo el dañado queda pendiente");
}

#[test]
fn recreating_the_sample_is_idempotent() {
    let e = require_engines!();
    let dir = tempfile::tempdir().unwrap();
    let a = sample::create(dir.path(), &e.qpdf).unwrap();
    let b = sample::create(dir.path(), &e.qpdf).unwrap();
    assert_eq!(a.paths, b.paths);
}
