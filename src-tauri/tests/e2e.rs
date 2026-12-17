use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tempfile::tempdir;
use vali_pdf_batcher_lib::engine::{FakeMerger, MergeInput};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotStatus, MergeRequest};
use vali_pdf_batcher_lib::models::{DocInfo, DocStatus, Plan, PlanConfig};
use vali_pdf_batcher_lib::order::{sort_docs, OrderKey};
use vali_pdf_batcher_lib::{plan::plan_lots, scan::expand_paths};

const CFG: PlanConfig = PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };

/// Crea `doc1.pdf`.. con las páginas dadas, escanea la carpeta y devuelve los docs ordenados.
fn scan_docs(dir: &Path, pages: &[u32]) -> Vec<DocInfo> {
    for i in 0..pages.len() {
        fs::write(dir.join(format!("doc{}.pdf", i + 1)), b"%PDF-1.4").unwrap();
    }
    let paths = expand_paths(&[dir.to_string_lossy().into_owned()]);
    assert_eq!(paths.len(), pages.len());
    let mut docs: Vec<DocInfo> = paths
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap().to_string();
            let idx: usize = name.trim_start_matches("doc").trim_end_matches(".pdf").parse().unwrap();
            DocInfo { path: p.clone(), name, size: 8, pages: Some(pages[idx - 1]), status: DocStatus::Ok, modified: 0, created: 0, read_only: false, piece: None, omit_pages: Vec::new(), features: Default::default() }
        })
        .collect();
    sort_docs(&mut docs, OrderKey::Natural, false);
    docs
}

fn request(docs: &[DocInfo], plan: &Plan, dest: &Path) -> MergeRequest {
    MergeRequest {
        lots: plan
            .lots
            .iter()
            .map(|l| LotJob {
                n: l.n,
                inputs: l
                    .docs
                    .iter()
                    .map(|i| MergeInput { path: docs[*i].path.clone().into(), password: None, pages: docs[*i].pages.unwrap(), size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() })
                    .collect(),
                first: docs[l.docs[0]].name.clone(),
                last: docs[*l.docs.last().unwrap()].name.clone(),
                folder: String::new(),
            })
            .collect(),
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: Default::default(),
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

fn file_names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    v.sort();
    v
}

fn assert_inputs_untouched(dir: &Path, n: usize) {
    for i in 1..=n {
        assert_eq!(fs::read(dir.join(format!("doc{i}.pdf"))).unwrap(), b"%PDF-1.4", "doc{i} cambió");
    }
    assert_eq!(file_names(dir).len(), n, "la carpeta de entrada cambió");
}

#[test]
fn folder_to_sealed_lots_without_splitting_any_document() {
    let input = tempdir().unwrap();
    let output = tempdir().unwrap();
    let docs = scan_docs(input.path(), &[12, 6, 30, 22, 28, 31]);

    let plan = plan_lots(&docs, &CFG).unwrap();
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![48, 50, 31]);

    let out = output.path().join("Unidos");
    let req = request(&docs, &plan, &out);
    let results = run_merge(&req, &FakeMerger, &AtomicBool::new(false), &mut |_| {});
    assert_eq!(results.len(), 3);
    for (r, l) in results.iter().zip(&plan.lots) {
        assert_eq!(r.status, LotStatus::Sealed);
        assert_eq!(r.pages, l.pages);
    }
    for (name, pages) in [("Lote_001_p48.pdf", 48), ("Lote_002_p50.pdf", 50), ("Lote_003_p31.pdf", 31)] {
        assert_eq!(fs::read_to_string(out.join(name)).unwrap(), format!("%PDF-1.7 fake {pages}"));
    }
    let names = file_names(&out);
    assert_eq!(names.len(), 3);
    assert!(names.iter().all(|n| !n.ends_with(".part")));
    assert_inputs_untouched(input.path(), 6);
}

#[test]
fn oversized_document_goes_alone_flagged_and_is_still_merged() {
    let input = tempdir().unwrap();
    let output = tempdir().unwrap();
    // doc2 (60 págs.) supera el límite de 50.
    let docs = scan_docs(input.path(), &[10, 60, 20, 15]);
    let plan = plan_lots(&docs, &CFG).unwrap();

    assert_eq!(plan.lots.len(), 3);
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![10, 60, 35]);
    let big = &plan.lots[1];
    assert!(big.exceeds);
    assert_eq!(big.docs.len(), 1);
    assert_eq!(docs[big.docs[0]].name, "doc2.pdf");
    assert!(!plan.lots[0].exceeds && !plan.lots[2].exceeds);
    assert_eq!(plan.stats.exceeds, 1);
    // Ningún documento partido ni repetido.
    let mut all: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).collect();
    all.sort();
    assert_eq!(all, vec![0, 1, 2, 3]);

    let req = request(&docs, &plan, output.path());
    let results = run_merge(&req, &FakeMerger, &AtomicBool::new(false), &mut |_| {});
    assert_eq!(results.len(), 3);
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed));
    assert_eq!(fs::read_to_string(output.path().join("Lote_002_p60.pdf")).unwrap(), "%PDF-1.7 fake 60");
    assert_eq!(file_names(output.path()).len(), 3);
    assert_inputs_untouched(input.path(), 4);
}

#[test]
fn non_ok_documents_stay_pending_and_out_of_every_lot() {
    let input = tempdir().unwrap();
    let output = tempdir().unwrap();
    let mut docs = scan_docs(input.path(), &[20, 30, 25, 10, 15]);
    // doc2: cifrado; doc4: corrupto. Ambos sin páginas conocidas.
    docs[1].status = DocStatus::NeedsPassword;
    docs[1].pages = None;
    docs[3].status = DocStatus::Corrupt;
    docs[3].pages = None;

    let plan = plan_lots(&docs, &CFG).unwrap();
    assert_eq!(plan.pending, vec![1, 3]);
    let in_lots: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).collect();
    assert_eq!(in_lots, vec![0, 2, 4]);
    // 20 + 25 = 45; con 15 serían 60 > 50.
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![45, 15]);

    let req = request(&docs, &plan, output.path());
    let results = run_merge(&req, &FakeMerger, &AtomicBool::new(false), &mut |_| {});
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed));
    assert_eq!(file_names(output.path()), vec!["Lote_001_p45.pdf", "Lote_002_p15.pdf"]);
    assert_inputs_untouched(input.path(), 5);
}

#[test]
fn cancel_before_start_produces_nothing() {
    let input = tempdir().unwrap();
    let output = tempdir().unwrap();
    let docs = scan_docs(input.path(), &[12, 6, 30, 22, 28, 31]);
    let plan = plan_lots(&docs, &CFG).unwrap();
    let out = output.path().join("Unidos");
    let req = request(&docs, &plan, &out);

    let results = run_merge(&req, &FakeMerger, &AtomicBool::new(true), &mut |_| {});
    // Comportamiento real: los lotes no iniciados no generan resultado.
    assert!(results.is_empty());
    assert!(!out.exists() || file_names(&out).is_empty());
    assert_inputs_untouched(input.path(), 6);
}

#[test]
fn cancel_after_first_lot_keeps_it_sealed_and_skips_the_rest() {
    let input = tempdir().unwrap();
    let output = tempdir().unwrap();
    let docs = scan_docs(input.path(), &[12, 6, 30, 22, 28, 31]);
    let plan = plan_lots(&docs, &CFG).unwrap();
    let out = output.path().join("Unidos");
    let req = request(&docs, &plan, &out);

    let cancel = AtomicBool::new(false);
    let results = run_merge(&req, &FakeMerger, &cancel, &mut |p| {
        if p.lots_sealed >= 1 {
            cancel.store(true, Ordering::SeqCst);
        }
    });
    // Comportamiento real: solo se devuelve el lote ya procesado.
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].status, LotStatus::Sealed);
    assert_eq!(file_names(&out), vec!["Lote_001_p48.pdf"]);
    assert_eq!(fs::read_to_string(out.join("Lote_001_p48.pdf")).unwrap(), "%PDF-1.7 fake 48");
    assert_inputs_untouched(input.path(), 6);
}
