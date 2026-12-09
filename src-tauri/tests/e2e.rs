use std::fs;
use std::sync::atomic::AtomicBool;
use tempfile::tempdir;
use vali_pdf_batcher_lib::engine::{FakeMerger, MergeInput};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotStatus, MergeRequest};
use vali_pdf_batcher_lib::models::{DocInfo, DocStatus, PlanConfig};
use vali_pdf_batcher_lib::order::{sort_docs, OrderKey};
use vali_pdf_batcher_lib::{plan::plan_lots, scan::expand_paths};

#[test]
fn folder_to_sealed_lots_without_splitting_any_document() {
    let t = tempdir().unwrap();
    let pages = [12u32, 6, 30, 22, 28, 31];
    for (i, _) in pages.iter().enumerate() {
        fs::write(t.path().join(format!("doc{}.pdf", i + 1)), b"%PDF-1.4").unwrap();
    }
    let paths = expand_paths(&[t.path().to_string_lossy().into_owned()]);
    assert_eq!(paths.len(), 6);

    let mut docs: Vec<DocInfo> = paths
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap().to_string();
            let idx: usize = name.trim_start_matches("doc").trim_end_matches(".pdf").parse().unwrap();
            DocInfo { path: p.clone(), name, size: 8, pages: Some(pages[idx - 1]), status: DocStatus::Ok, modified: 0 }
        })
        .collect();
    sort_docs(&mut docs, OrderKey::Natural, false);

    let plan = plan_lots(&docs, &PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5 }).unwrap();
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![48, 50, 31]);

    let out = t.path().join("Unidos");
    let req = MergeRequest {
        lots: plan
            .lots
            .iter()
            .map(|l| LotJob {
                n: l.n,
                inputs: l
                    .docs
                    .iter()
                    .map(|i| MergeInput { path: docs[*i].path.clone().into(), password: None, pages: docs[*i].pages.unwrap() })
                    .collect(),
                first: docs[l.docs[0]].name.clone(),
                last: docs[*l.docs.last().unwrap()].name.clone(),
            })
            .collect(),
        dest: out.clone(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
    };
    let results = run_merge(&req, &FakeMerger, &AtomicBool::new(false), &mut |_| {});
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed));
    assert!(out.join("Lote_001_p48.pdf").exists());
    assert!(out.join("Lote_002_p50.pdf").exists());
    assert!(out.join("Lote_003_p31.pdf").exists());
}
