//! Reintento verificable de lotes fallidos (P4): el lote reintentado conserva su identidad (número, total y nombre de archivo) y no
//! toca lo ya sellado. El reloj original lo aplica `run_guarded_at` (ver las pruebas de `lib.rs`).
use super::*;
use crate::engine::FakeMerger;
use crate::report::RetryInfo;
use tempfile::tempdir;

fn job(n: u32, pages: u32) -> LotJob {
    LotJob {
        n,
        inputs: vec![MergeInput { path: format!("d{n}.pdf").into(), password: None, pages, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }],
        first: format!("d{n}"),
        last: format!("d{n}"),
        folder: String::new(),
    }
}

fn req(dest: &Path, lots: Vec<LotJob>, template: &str) -> MergeRequest {
    MergeRequest {
        lots,
        dest: dest.to_path_buf(),
        template: template.into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

/// Une como siempre salvo los lotes cuyo documento se llama `d{n}.pdf` con `n` en `bad`: esos fallan como un archivo dañado.
struct FailsOn(Vec<u32>);
impl PdfMerger for FailsOn {
    fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
        let name = i[0].path.file_name().unwrap().to_string_lossy().into_owned();
        if self.0.iter().any(|n| name == format!("d{n}.pdf")) {
            fs::write(o, b"basura").unwrap();
            return Err(EngineError::Corrupt("roto".into()));
        }
        FakeMerger.merge(i, o)
    }
}

fn go(r: &MergeRequest, m: &dyn PdfMerger) -> Vec<LotResult> {
    let mut results = Vec::new();
    let mut ignore = |_p: Progress| {};
    run_merge_into(r, m, &AtomicBool::new(false), &AtomicBool::new(false), &mut ignore, chrono::Local::now(), &mut results);
    results
}

fn retry_info(attempt: u32, total: u32) -> RetryInfo {
    RetryInfo { of: "corrida-1".into(), attempt, total_lots: total, stamp: String::new() }
}

#[test]
fn a_retried_lot_keeps_its_number_total_and_file_name() {
    let t = tempdir().unwrap();
    let tpl = "Lote_{n:3}_de_{total}";
    let first = req(t.path(), vec![job(1, 4), job(2, 7), job(3, 2)], tpl);
    let res = go(&first, &FailsOn(vec![2]));
    assert_eq!(res.iter().map(|r| r.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Failed, LotStatus::Sealed]);
    assert!(!t.path().join("Lote_002_de_3.pdf").exists());
    assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".part")), "el fallo no deja .part");

    let before: Vec<Vec<u8>> = ["Lote_001_de_3.pdf", "Lote_003_de_3.pdf"].iter().map(|f| fs::read(t.path().join(f)).unwrap()).collect();
    let mut again = req(t.path(), vec![job(2, 7)], tpl);
    again.extras.retry = Some(retry_info(1, 3));
    let res = go(&again, &FakeMerger);
    assert_eq!(res.len(), 1);
    assert_eq!((res[0].n, res[0].status), (2, LotStatus::Sealed));
    assert_eq!(res[0].file.as_deref(), Some("Lote_002_de_3.pdf"), "mismo nombre: ni renumera ni cambia {{total}}");
    assert!(t.path().join("Lote_002_de_3.pdf").exists());
    assert!(!t.path().join("Lote_002_de_3 (2).pdf").exists(), "el lote fallido no dejó archivo: no se renombra");
    let after: Vec<Vec<u8>> = ["Lote_001_de_3.pdf", "Lote_003_de_3.pdf"].iter().map(|f| fs::read(t.path().join(f)).unwrap()).collect();
    assert_eq!(before, after, "los lotes ya sellados no cambian");
}

#[test]
fn without_a_retry_the_total_is_the_number_of_lots_in_the_request() {
    let t = tempdir().unwrap();
    let r = req(t.path(), vec![job(2, 7)], "L{n}_de_{total}");
    assert_eq!(plan_total(&r), 1);
    let mut r2 = r.clone();
    r2.extras.retry = Some(retry_info(1, 0));
    assert_eq!(plan_total(&r2), 1, "sin total original se usa el de la petición");
    r2.extras.retry = Some(retry_info(1, 5));
    assert_eq!(plan_total(&r2), 5);
}

#[test]
fn a_lot_that_fails_again_stays_failed_and_counts_as_one_more_attempt() {
    let t = tempdir().unwrap();
    let mut r = req(t.path(), vec![job(2, 7)], "Lote_{n:3}");
    r.extras.retry = Some(retry_info(2, 3));
    let res = go(&r, &FailsOn(vec![2]));
    assert_eq!((res[0].n, res[0].status), (2, LotStatus::Failed));
    assert!(res[0].error_msg.is_some(), "conserva su causa");
    assert!(fs::read_dir(t.path()).unwrap().flatten().next().is_none(), "no queda ningún archivo");
}

#[test]
fn a_file_with_the_same_name_left_by_someone_else_follows_the_chosen_policy() {
    let t = tempdir().unwrap();
    fs::write(t.path().join("Lote_002.pdf"), b"ajeno").unwrap();
    let mut r = req(t.path(), vec![job(2, 7)], "Lote_{n:3}");
    r.extras.retry = Some(retry_info(1, 3));
    let res = go(&r, &FakeMerger);
    assert_eq!(res[0].file.as_deref(), Some("Lote_002 (2).pdf"));
    assert_eq!(fs::read(t.path().join("Lote_002.pdf")).unwrap(), b"ajeno");
}

#[test]
fn the_retry_travels_in_the_request_and_is_optional() {
    let plain: crate::report::Extras = serde_json::from_str("{}").unwrap();
    assert!(plain.retry.is_none());
    let json = r#"{"retry":{"of":"abc","attempt":2,"totalLots":4,"stamp":"2026-12-16T10:30:00-05:00"}}"#;
    let e: crate::report::Extras = serde_json::from_str(json).unwrap();
    let r = e.retry.expect("trae el reintento");
    assert_eq!((r.of.as_str(), r.attempt, r.total_lots), ("abc", 2, 4));
    assert!(r.clock().is_some());
    assert!(serde_json::to_string(&plain).unwrap().find("retry").is_none(), "sin reintento no se serializa");
    assert!(RetryInfo { stamp: "no es una fecha".into(), ..r }.clock().is_none());
}
