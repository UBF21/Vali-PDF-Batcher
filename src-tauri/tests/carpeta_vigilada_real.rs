//! Carpeta vigilada (spec G) con el hilo de sondeo REAL sobre carpetas temporales reales: PDFs sintéticos, una copia lenta por trozos,
//! un archivo abierto por otro programa, archivos solo en la nube (proveedor de pruebas de la API de OneDrive), una carpeta que
//! desaparece y la parada. El conjunto entregado se une con qpdf para comprobar que es el correcto.
mod common;

use common::*;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use vali_pdf_batcher_lib::engine::{MergeInput, PdfMerger, PdfReader};
use vali_pdf_batcher_lib::watch::worker::{BatchEvent, Event, Pace, Sink, Watcher};
use vali_pdf_batcher_lib::watch::{ProcessedKey, Rules, Validated};

/// Guarda los eventos del hilo.
#[derive(Default)]
struct Recorder(Mutex<Vec<(Instant, Event)>>);

impl Sink for Recorder {
    fn emit(&self, ev: Event) {
        self.0.lock().unwrap().push((Instant::now(), ev));
    }
}

impl Recorder {
    fn batches(&self) -> Vec<(Instant, BatchEvent)> {
        self.0.lock().unwrap().iter().filter_map(|(t, e)| if let Event::Batch(b) = e { Some((*t, b.clone())) } else { None }).collect()
    }
    fn states(&self) -> Vec<String> {
        self.0.lock().unwrap().iter().filter_map(|(_, e)| if let Event::State(s) = e { Some(s.phase.clone()) } else { None }).collect()
    }
    fn notices(&self, kind: &str) -> Vec<Vec<String>> {
        self.0.lock().unwrap().iter().filter_map(|(_, e)| if let Event::Notice(n) = e { (n.kind == kind).then(|| n.paths.clone()) } else { None }).collect()
    }
}

const PACE: Pace = Pace { poll: Duration::from_millis(200), max_entries: 20_000 };

fn watch(folder: &Path, quiet_ms: u64, min: u32, ignore: &[ProcessedKey]) -> (Watcher, Arc<Recorder>) {
    let rec = Arc::new(Recorder::default());
    let v = Validated { folder: folder.to_path_buf(), recursive: true, rules: Rules { quiet: Duration::from_millis(quiet_ms), min_docs: min, max_wait: None } };
    (Watcher::spawn(&v, ignore, rec.clone(), PACE), rec)
}

fn wait_until(what: &str, ms: u64, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < end {
        if f() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("tiempo agotado esperando: {what}");
}

fn names(b: &BatchEvent) -> Vec<String> {
    let mut n: Vec<_> = b.files.iter().map(|f| Path::new(&f.path).file_name().unwrap().to_string_lossy().into_owned()).collect();
    n.sort();
    n
}

#[test]
fn tres_pdfs_se_entregan_juntos_y_la_union_tiene_todas_sus_paginas() {
    let t = tempfile::tempdir().unwrap();
    let (mut w, rec) = watch(t.path(), 1000, 3, &[]);
    let paths: Vec<PathBuf> = [("a.pdf", 1), ("b.pdf", 2), ("c.pdf", 3)].iter().map(|(n, p)| write_pdf(t.path(), n, *p)).collect();
    let written = Instant::now();
    wait_until("el conjunto de 3", 8000, || !rec.batches().is_empty());
    let (at, batch) = rec.batches().remove(0);
    assert!(at.duration_since(written) <= Duration::from_secs(6), "en ≤ quiet + 5 s (criterio 1)");
    assert_eq!(names(&batch), vec!["a.pdf", "b.pdf", "c.pdf"]);
    assert!(batch.run_id.starts_with("watch-"));
    assert!(rec.states().contains(&"ready".to_string()));
    if let Some(e) = engines() {
        let out = t.path().join("..").join(format!("{}-union.pdf", t.path().file_name().unwrap().to_string_lossy()));
        let inputs: Vec<_> = paths.iter().map(|p| MergeInput { path: p.clone(), password: None, pages: 0, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }).collect();
        assert_eq!(e.merger().merge(&inputs, &out).unwrap(), 6);
        assert_eq!(e.reader.inspect(&out, None).unwrap().pages, 6);
        fs::remove_file(out).unwrap();
    }
    w.stop();
}

#[test]
fn una_copia_lenta_por_trozos_no_se_toma_hasta_terminar() {
    let t = tempfile::tempdir().unwrap();
    let (mut w, rec) = watch(t.path(), 1000, 1, &[]);
    let bytes = build_pdf(&Spec::new("lento", 4));
    let target = t.path().join("escaner.pdf");
    let mut f = fs::File::create(&target).unwrap();
    for chunk in bytes.chunks(bytes.len() / 6 + 1) {
        f.write_all(chunk).unwrap();
        f.flush().unwrap();
        std::thread::sleep(Duration::from_millis(450));
        assert!(rec.batches().is_empty(), "se tomó un PDF a medio copiar");
    }
    drop(f);
    let done = Instant::now();
    wait_until("el PDF ya completo", 6000, || !rec.batches().is_empty());
    let (at, batch) = rec.batches().remove(0);
    assert!(at >= done);
    assert_eq!(batch.files[0].size, bytes.len() as u64, "la instantánea es la del archivo completo");
    w.stop();
}

#[cfg(windows)]
#[test]
fn un_pdf_abierto_por_otro_programa_espera_a_que_lo_suelte() {
    let t = tempfile::tempdir().unwrap();
    let p = write_pdf(t.path(), "abierto.pdf", 1);
    let writer = fs::OpenOptions::new().append(true).open(&p).unwrap();
    let (mut w, rec) = watch(t.path(), 600, 1, &[]);
    std::thread::sleep(Duration::from_millis(3000));
    assert!(rec.batches().is_empty(), "con un escritor abierto no se toma");
    drop(writer);
    wait_until("al soltarlo", 6000, || !rec.batches().is_empty());
    w.stop();
}

#[test]
fn tras_el_acuse_solo_se_entrega_lo_nuevo_y_lo_procesado_no_vuelve() {
    let t = tempfile::tempdir().unwrap();
    write_pdf(t.path(), "uno.pdf", 1);
    let (mut w, rec) = watch(t.path(), 500, 1, &[]);
    wait_until("el primero", 6000, || rec.batches().len() == 1);
    let first = rec.batches().remove(0).1;
    write_pdf(t.path(), "dos.pdf", 1);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(rec.batches().len(), 1, "sin acuse no se entrega otro conjunto");
    assert_eq!(w.ack("otro-run", &first.files, &[]), None);
    assert_eq!(w.ack(&first.run_id, &first.files, &[]), Some(vec![]));
    wait_until("el segundo", 6000, || rec.batches().len() == 2);
    assert_eq!(names(&rec.batches()[1].1), vec!["dos.pdf"]);
    w.stop();
    // Una vigilancia nueva con la lista de procesados no vuelve a unir «uno.pdf».
    let (mut again, rec2) = watch(t.path(), 500, 1, &first.files);
    wait_until("solo dos.pdf", 6000, || !rec2.batches().is_empty());
    assert_eq!(names(&rec2.batches()[0].1), vec!["dos.pdf"]);
    again.stop();
}

#[test]
fn si_la_carpeta_desaparece_se_pausa_con_motivo_y_el_hilo_termina() {
    let t = tempfile::tempdir().unwrap();
    let inbox = t.path().join("usb");
    fs::create_dir(&inbox).unwrap();
    let (w, rec) = watch(&inbox, 500, 1, &[]);
    std::thread::sleep(Duration::from_millis(400));
    fs::remove_dir_all(&inbox).unwrap();
    wait_until("la pausa", 4000, || !w.is_running());
    assert_eq!(rec.states().last().map(String::as_str), Some("paused"));
    let st = w.state();
    assert_eq!(st.reason.unwrap().code, "engine.watch.folderGone");
}

#[test]
fn detener_mientras_espera_deja_la_carpeta_intacta_y_tarda_menos_de_3_s() {
    let t = tempfile::tempdir().unwrap();
    let a = write_pdf(t.path(), "a.pdf", 1);
    let before = fs::read(&a).unwrap();
    let (mut w, rec) = watch(t.path(), 60_000, 1, &[]);
    std::thread::sleep(Duration::from_millis(700));
    let started = Instant::now();
    w.stop();
    assert!(started.elapsed() < Duration::from_secs(3), "parada en {:?}", started.elapsed());
    assert!(!w.is_running());
    assert!(rec.batches().is_empty());
    assert_eq!(fs::read(&a).unwrap(), before, "el original no se tocó");
    assert_eq!(fs::read_dir(t.path()).unwrap().count(), 1, "nada nuevo en la carpeta");
}

#[test]
fn miles_de_archivos_respetan_el_tope_y_avisan_una_vez() {
    let t = tempfile::tempdir().unwrap();
    let bytes = build_pdf(&Spec::new("x", 1));
    for i in 0..1500 {
        fs::write(t.path().join(format!("f{i:05}.pdf")), &bytes).unwrap();
    }
    let rec = Arc::new(Recorder::default());
    let v = Validated { folder: t.path().to_path_buf(), recursive: true, rules: Rules { quiet: Duration::from_millis(400), min_docs: 1000, max_wait: None } };
    let mut w = Watcher::spawn(&v, &[], rec.clone(), Pace { poll: Duration::from_millis(200), max_entries: 1000 });
    wait_until("el conjunto con el tope", 20_000, || !rec.batches().is_empty());
    assert_eq!(rec.batches()[0].1.files.len(), 1000, "una pasada no pasa del tope");
    assert_eq!(rec.notices("overflow").len(), 1, "el aviso sale una sola vez");
    w.stop();
}

#[cfg(windows)]
#[test]
fn los_pdfs_solo_en_la_nube_se_ignoran_con_un_aviso_unico_y_no_se_descargan() {
    use common::cloud_provider::{provider, FETCHES};
    use std::sync::atomic::Ordering;
    let t = tempfile::tempdir().unwrap();
    let content: &'static Vec<u8> = Box::leak(Box::new(build_pdf(&Spec::new("nube", 1))));
    let _root = provider(t.path(), &["nube.pdf"], content);
    write_pdf(t.path(), "local.pdf", 1);
    let before = FETCHES.load(Ordering::SeqCst);
    let (mut w, rec) = watch(t.path(), 500, 1, &[]);
    wait_until("el local", 6000, || !rec.batches().is_empty());
    assert_eq!(names(&rec.batches()[0].1), vec!["local.pdf"]);
    std::thread::sleep(Duration::from_millis(800));
    let cloud = rec.notices("cloudOnly");
    assert_eq!(cloud.len(), 1, "un solo aviso aunque se vea en cada pasada");
    assert!(cloud[0][0].ends_with("nube.pdf"));
    assert_eq!(FETCHES.load(Ordering::SeqCst), before, "vigilar no descarga nada de la nube");
    w.stop();
}
