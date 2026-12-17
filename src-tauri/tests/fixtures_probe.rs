//! Sonda manual: analiza y une una carpeta de PDFs de prueba (VALI_FIXTURES) con los motores reales.
//! `#[ignore]`: no forma parte de la suite.
mod common;

#[allow(unused_imports)]
use common::*;
use std::collections::BTreeMap;
use std::sync::atomic::AtomicBool;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::engine::qpdf::WithRestrictions;
use vali_pdf_batcher_lib::engine::MergeInput;
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, MergeRequest};
use vali_pdf_batcher_lib::models::{DocStatus, PlanConfig};
use vali_pdf_batcher_lib::{plan::plan_lots, scan::expand_paths};

#[test]
#[ignore]
fn probe_fixture_folder() {
    let e = require_engines!();
    let (Ok(dir), Ok(out)) = (std::env::var("VALI_FIXTURES"), std::env::var("VALI_OUT")) else {
        eprintln!("saltada: define VALI_FIXTURES y VALI_OUT");
        return;
    };
    let pass = std::env::var("VALI_PASS").ok();
    let reader = WithRestrictions::new(&e.reader, e.qpdf.clone());
    let passwords: BTreeMap<&str, Option<&str>> = [("cifrado_con_clave.pdf", pass.as_deref())].into();
    let docs: Vec<_> = expand_paths(&[dir])
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap_or(p);
            inspect_one(&reader, p, passwords.get(name).copied().flatten())
        })
        .collect();
    for d in &docs {
        println!("{:<26} {:?} pages={:?} read_only={}", d.name, d.status, d.pages, d.read_only);
    }
    let cfg = PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
    let plan = plan_lots(&docs, &cfg).unwrap();
    println!("lotes={} pendientes={:?}", plan.lots.len(), plan.pending);
    let req = MergeRequest {
        lots: plan
            .lots
            .iter()
            .map(|l| LotJob {
                n: l.n,
                inputs: l
                    .docs
                    .iter()
                    .map(|i| MergeInput {
                        path: docs[*i].path.clone().into(),
                        password: if docs[*i].name == "cifrado_con_clave.pdf" { pass.as_deref().map(Into::into) } else { None },
                        pages: docs[*i].pages.unwrap_or(0),
                        size: Some(docs[*i].size),
                        modified: Some(docs[*i].modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() })
                    .collect(),
                first: docs[l.docs[0]].name.clone(),
                last: docs[*l.docs.last().unwrap_or(&l.docs[0])].name.clone(),
                folder: String::new(),
            })
            .collect(),
        dest: out.into(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: Default::default(),
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    };
    let results = run_merge(&req, &e.merger(), &AtomicBool::new(false), &mut |_| {});
    println!("{results:#?}");
    assert!(docs.iter().any(|d| d.status == DocStatus::Ok));
}
