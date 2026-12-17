//! P4 en la capa de comandos: el reintento se nombra con el reloj de la corrida original y la petición con un intento fuera de rango se rechaza.
use super::*;
use crate::engine::{FakeMerger, MergeInput};
use crate::merge::{Conflict, Layout, LotJob};
use crate::report::RetryInfo;
use chrono::TimeZone;

fn request(dest: &Path, template: &str) -> MergeRequest {
    let input = MergeInput { path: "a.pdf".into(), password: None, pages: 3, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
    MergeRequest {
        lots: vec![LotJob { n: 2, inputs: vec![input], first: "a".into(), last: "a".into(), folder: String::new() }],
        dest: dest.to_path_buf(),
        template: template.into(),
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

fn go(r: &MergeRequest, now: chrono::DateTime<chrono::Local>) -> Finished {
    run_guarded_at(r, &FakeMerger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, now)
}

#[test]
fn a_retry_names_the_lot_with_the_clock_of_the_original_run() {
    let t = tempfile::tempdir().unwrap();
    let original = chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap();
    let later = chrono::Local.with_ymd_and_hms(2026, 12, 8, 17, 40, 0).unwrap();
    let mut r = request(t.path(), "Lote_{n:3}_{fecha}_{hora}");
    r.extras.retry = Some(RetryInfo { of: "x".into(), attempt: 1, total_lots: 3, stamp: original.to_rfc3339() });
    let f = go(&r, later);
    assert_eq!(f.results[0].file.as_deref(), Some("Lote_002_2026-12-08_09-05.pdf"), "no «17-40»: el nombre es el que habría tenido");
    assert_eq!(f.started_at, original.to_rfc3339(), "la interfaz recibe el reloj con el que se nombró");
}

#[test]
fn without_a_retry_the_clock_is_now_and_it_is_announced() {
    let t = tempfile::tempdir().unwrap();
    let now = chrono::Local.with_ymd_and_hms(2026, 12, 8, 17, 40, 0).unwrap();
    let f = go(&request(t.path(), "Lote_{n:3}_{hora}"), now);
    assert_eq!(f.results[0].file.as_deref(), Some("Lote_002_17-40.pdf"));
    assert_eq!(chrono::DateTime::parse_from_rfc3339(&f.started_at).unwrap(), now);
    assert!(serde_json::to_string(&f).unwrap().contains("startedAt"));
}

#[test]
fn a_retry_with_an_attempt_out_of_range_is_rejected_before_anything_runs() {
    let t = tempfile::tempdir().unwrap();
    let pdf = t.path().join("a.pdf");
    fs::write(&pdf, b"%PDF-1.4").unwrap();
    let mut r = request(&t.path().join("salida"), "Lote_{n:3}");
    r.lots[0].inputs[0].path = pdf;
    for attempt in [0, 6, 99] {
        r.extras.retry = Some(RetryInfo { of: "x".into(), attempt, total_lots: 3, stamp: String::new() });
        let err = check_request(&r).expect_err("fuera de rango");
        assert!(err.contains("retryInvalid"), "{err}");
    }
    for attempt in [1, 5] {
        r.extras.retry = Some(RetryInfo { of: "x".into(), attempt, total_lots: 3, stamp: String::new() });
        assert!(check_request(&r).is_ok(), "el intento {attempt} vale");
    }
}
