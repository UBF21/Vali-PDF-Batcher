//! Hilo de sondeo: un pánico dentro se convierte en pausa con motivo, y los errores de carpeta conservan su detalle.
use super::*;
use crate::watch::Validated;
use std::fs;
use std::sync::Mutex;

/// Entrega los eventos a una lista; si `boom`, entra en pánico con cualquier estado que no sea la pausa.
#[derive(Default)]
struct TestSink {
    boom: bool,
    paused: Mutex<Vec<StateEvent>>,
}

impl Sink for TestSink {
    fn emit(&self, ev: Event) {
        if let Event::State(s) = ev {
            if s.phase == "paused" {
                self.paused.lock().unwrap().push(s);
            } else if self.boom {
                panic!("fallo provocado en la prueba");
            }
        }
    }
}

fn wait_paused(sink: &TestSink) -> StateEvent {
    let end = Instant::now() + Duration::from_secs(5);
    while Instant::now() < end {
        if let Some(s) = sink.paused.lock().unwrap().first().cloned() {
            return s;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("la vigilancia no se pausó");
}

fn spawn(folder: &Path, sink: Arc<TestSink>) -> Watcher {
    let v = Validated {
        folder: folder.to_path_buf(),
        recursive: true,
        rules: crate::watch::Rules { quiet: Duration::from_secs(60), min_docs: 5, max_wait: None },
    };
    Watcher::spawn(&v, &[], sink, Pace { poll: Duration::from_millis(30), max_entries: 1000 })
}

#[test]
fn un_panico_en_el_hilo_pausa_con_un_motivo_interno() {
    let t = tempfile::tempdir().unwrap();
    let sink = Arc::new(TestSink { boom: true, ..Default::default() });
    let mut w = spawn(t.path(), sink.clone());
    // Un PDF nuevo cambia la fase y el sumidero entra en pánico dentro del hilo.
    fs::write(t.path().join("a.pdf"), b"%PDF-1.4").unwrap();
    let paused = wait_paused(&sink);
    let reason = paused.reason.expect("la pausa lleva su motivo");
    assert_eq!(reason.code, "engine.watch.internal");
    assert_eq!(reason.params.get("detail").map(String::as_str), Some("fallo provocado en la prueba"));
    assert!(!w.is_running() || w.state().phase == "paused");
    w.stop();
}

#[test]
fn el_texto_del_panico_se_extrae_de_str_y_de_string() {
    assert_eq!(panic_detail(&"uno"), "uno");
    assert_eq!(panic_detail(&String::from("dos")), "dos");
    assert_eq!(panic_detail(&42_u32), "sin detalle");
}

#[test]
fn una_carpeta_que_no_existe_es_folder_gone() {
    let t = tempfile::tempdir().unwrap();
    let e = check_folder(&t.path().join("no-existe")).unwrap_err();
    assert_eq!(e.code, "engine.watch.folderGone");
}

#[test]
fn un_archivo_en_lugar_de_la_carpeta_es_folder_gone() {
    let t = tempfile::tempdir().unwrap();
    let f = t.path().join("archivo.txt");
    fs::write(&f, "x").unwrap();
    assert_eq!(check_folder(&f).unwrap_err().code, "engine.watch.folderGone");
    assert!(check_folder(t.path()).is_ok());
}

#[test]
fn el_error_de_lectura_conserva_el_detalle_del_sistema() {
    let e = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "acceso denegado de prueba");
    let m = unreadable(&e);
    assert_eq!(m.code, "engine.watch.unreadable");
    assert_eq!(m.params.get("detail").map(String::as_str), Some("acceso denegado de prueba"));
}
