//! Pruebas del `Tracker` con tiempo simulado: ningún sueño real.
use super::*;

fn rules(quiet: u64, min: u32, max_wait: Option<u64>) -> Rules {
    Rules { quiet: Duration::from_secs(quiet), min_docs: min, max_wait: max_wait.map(Duration::from_secs) }
}

fn seen(name: &str, size: u64, mtime_s: i64) -> Seen {
    let path = PathBuf::from(format!(r"C:\entrada\{name}"));
    Seen { key: crate::scan::dedup_key(&path.to_string_lossy()), path, size, mtime_ns: i128::from(mtime_s) * 1_000_000_000 }
}

/// Reloj simulado: `at(s)` es el instante `s` segundos después del origen.
struct Clock(Instant);
impl Clock {
    fn at(&self, s: u64) -> Instant {
        self.0 + Duration::from_secs(s)
    }
}

/// Una pasada en `s` con `files` y prueba de lectura correcta de lo que toque.
fn pass(t: &mut Tracker, c: &Clock, s: u64, files: &[Seen]) {
    t.observe(c.at(s), files);
    for f in t.to_probe(c.at(s)) {
        t.probed(c.at(s), &f.key, Probe::Ready);
    }
}

#[test]
fn un_archivo_es_estable_tras_quiet_y_dos_observaciones_iguales() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    let a = [seen("a.pdf", 10, 1)];
    pass(&mut t, &c, 0, &a);
    assert_eq!(t.status(c.at(0)).phase, Phase::Settling);
    pass(&mut t, &c, 2, &a);
    assert!(!t.is_ready(c.at(2)), "aún no pasaron 5 s");
    assert_eq!(t.status(c.at(2)).secs_left, Some(3));
    pass(&mut t, &c, 6, &a);
    assert!(t.is_ready(c.at(6)));
}

#[test]
fn un_salto_largo_del_reloj_no_cuenta_sin_otra_observacion() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    pass(&mut t, &c, 0, &[seen("a.pdf", 10, 1)]);
    // Suspensión: el reloj salta una hora, pero solo hubo UNA observación.
    assert!(t.to_probe(c.at(3600)).is_empty());
    assert!(!t.is_ready(c.at(3600)));
    pass(&mut t, &c, 3602, &[seen("a.pdf", 10, 1)]);
    assert!(t.is_ready(c.at(3602)), "con la segunda observación igual sí");
}

#[test]
fn una_copia_lenta_reinicia_el_plazo_en_cada_cambio() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    for (i, s) in [0u64, 2, 4, 6, 8].iter().enumerate() {
        pass(&mut t, &c, *s, &[seen("grande.pdf", 1000 * (i as u64 + 1), *s as i64)]);
        assert!(!t.is_ready(c.at(*s)), "crece en {s}");
    }
    let last = [seen("grande.pdf", 5000, 8)];
    pass(&mut t, &c, 10, &last);
    assert!(!t.is_ready(c.at(10)), "solo 2 s sin cambios");
    pass(&mut t, &c, 13, &last);
    assert!(t.is_ready(c.at(13)));
}

#[test]
fn el_minimo_espera_y_un_inestable_bloquea_el_conjunto() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 3, None), &[]);
    let two = [seen("a.pdf", 1, 1), seen("b.pdf", 1, 1)];
    pass(&mut t, &c, 0, &two);
    pass(&mut t, &c, 6, &two);
    assert_eq!(t.status(c.at(6)).phase, Phase::Waiting);
    assert_eq!(t.status(c.at(6)).secs_left, None, "sin temporizador no hay plazo");
    assert!(!t.is_ready(c.at(6)), "2 de 3");
    let three = [seen("a.pdf", 1, 1), seen("b.pdf", 1, 1), seen("c.pdf", 1, 1)];
    pass(&mut t, &c, 8, &three);
    assert!(!t.is_ready(c.at(8)), "c.pdf aún es inestable: nada se une");
    pass(&mut t, &c, 14, &three);
    assert!(t.is_ready(c.at(14)));
}

#[test]
fn el_temporizador_une_lo_estable_pero_nunca_fuerza_un_inestable() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 10, Some(60)), &[]);
    let a = [seen("a.pdf", 1, 1)];
    pass(&mut t, &c, 0, &a);
    pass(&mut t, &c, 6, &a);
    assert_eq!(t.status(c.at(6)).secs_left, Some(54));
    assert!(!t.is_ready(c.at(30)));
    let with_b = [seen("a.pdf", 1, 1), seen("b.pdf", 1, 58)];
    pass(&mut t, &c, 58, &with_b);
    assert!(!t.is_ready(c.at(61)), "venció, pero b.pdf es inestable");
    pass(&mut t, &c, 64, &with_b);
    assert!(t.is_ready(c.at(64)), "vencido y todo estable: se une aunque falten documentos");
}

#[test]
fn un_archivo_borrado_a_mitad_se_descarta_y_el_resto_sigue() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    let two = [seen("a.pdf", 1, 1), seen("b.pdf", 1, 1)];
    pass(&mut t, &c, 0, &two);
    pass(&mut t, &c, 2, &[seen("a.pdf", 1, 1)]);
    pass(&mut t, &c, 6, &[seen("a.pdf", 1, 1)]);
    let got = t.take_ready(c.at(6), "r1").unwrap();
    assert_eq!(got.len(), 1);
    assert!(got[0].path.ends_with("a.pdf"));
}

#[test]
fn lo_procesado_no_se_vuelve_a_unir_salvo_que_cambie() {
    let c = Clock(Instant::now());
    let processed = [ProcessedKey { path: r"C:\ENTRADA\a.pdf".into(), size: 1, mtime: 1 }];
    let mut t = Tracker::new(rules(5, 1, None), &processed);
    pass(&mut t, &c, 0, &[seen("a.pdf", 1, 1)]);
    pass(&mut t, &c, 6, &[seen("a.pdf", 1, 1)]);
    assert_eq!(t.status(c.at(6)).phase, Phase::Idle, "la huella coincide (sin distinguir mayúsculas)");
    // Reescrito con otro tamaño: la huella cambió y se vuelve a considerar.
    pass(&mut t, &c, 8, &[seen("a.pdf", 2, 8)]);
    pass(&mut t, &c, 14, &[seen("a.pdf", 2, 8)]);
    assert!(t.is_ready(c.at(14)));
}

#[test]
fn un_archivo_ocupado_vuelve_a_esperar_y_uno_que_no_es_pdf_se_ignora() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    let files = [seen("ocupado.pdf", 1, 1), seen("falso.pdf", 1, 1)];
    t.observe(c.at(0), &files);
    t.observe(c.at(6), &files);
    let probes = t.to_probe(c.at(6));
    assert_eq!(probes.len(), 2);
    t.probed(c.at(6), &seen("ocupado.pdf", 1, 1).key, Probe::Busy);
    t.probed(c.at(6), &seen("falso.pdf", 1, 1).key, Probe::Reject);
    assert_eq!(t.status(c.at(6)).docs, 1, "el falso ya no cuenta");
    assert!(!t.is_ready(c.at(8)), "el ocupado vuelve a esperar");
    pass(&mut t, &c, 8, &files);
    pass(&mut t, &c, 12, &files);
    let got = t.take_ready(c.at(12), "r1").unwrap();
    assert_eq!(got.len(), 1, "solo el ocupado, ya libre");
}

#[test]
fn dos_conjuntos_seguidos_no_se_solapan_hasta_el_acuse() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    let a = [seen("a.pdf", 1, 1)];
    pass(&mut t, &c, 0, &a);
    pass(&mut t, &c, 6, &a);
    assert!(t.take_ready(c.at(6), "r1").is_some());
    assert_eq!(t.status(c.at(6)).phase, Phase::Ready);
    let ab = [seen("a.pdf", 1, 1), seen("b.pdf", 1, 7)];
    pass(&mut t, &c, 7, &ab);
    pass(&mut t, &c, 14, &ab);
    assert!(t.take_ready(c.at(14), "r2").is_none(), "r1 sin acuse");
    assert!(t.ack(c.at(14), "otro", &[], &[]).is_none(), "acuse de otra corrida");
    let done = [ProcessedKey { path: r"C:\entrada\a.pdf".into(), size: 1, mtime: 1 }];
    assert_eq!(t.ack(c.at(15), "r1", &done, &[]), Some(vec![]));
    let got = t.take_ready(c.at(15), "r2").unwrap();
    assert_eq!(got.len(), 1);
    assert!(got[0].path.ends_with("b.pdf"), "solo el nuevo");
}

#[test]
fn un_fallo_reintenta_tras_quiet_y_al_tercero_queda_en_pausa() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    let a = [seen("a.pdf", 1, 1)];
    let path = a[0].path.to_string_lossy().into_owned();
    let mut s = 0;
    for attempt in 1..=3 {
        pass(&mut t, &c, s, &a);
        pass(&mut t, &c, s + 6, &a);
        let run = format!("r{attempt}");
        assert!(t.take_ready(c.at(s + 6), &run).is_some(), "intento {attempt}");
        let gave_up = t.ack(c.at(s + 6), &run, &[], std::slice::from_ref(&path)).unwrap();
        assert_eq!(gave_up.is_empty(), attempt < 3);
        assert!(!t.is_ready(c.at(s + 6)), "tras un fallo vuelve a esperar");
        s += 10;
    }
    pass(&mut t, &c, s, &a);
    pass(&mut t, &c, s + 6, &a);
    assert_eq!(t.status(c.at(s + 6)).phase, Phase::Idle, "en pausa: no se vuelve a tomar");
}

#[test]
fn sin_archivos_esta_en_reposo() {
    let t = Tracker::new(rules(5, 1, Some(60)), &[]);
    let now = Instant::now();
    assert_eq!(t.status(now), Status { phase: Phase::Idle, docs: 0, stable: 0, secs_left: None });
    assert!(!t.is_ready(now));
}

#[test]
fn si_al_abrirlo_el_tamano_real_no_es_el_del_listado_vuelve_a_esperar_con_la_instantanea_real() {
    let c = Clock(Instant::now());
    let mut t = Tracker::new(rules(5, 1, None), &[]);
    // El listado de la carpeta va atrasado (Windows lo actualiza al cerrar el archivo): dice 10 bytes; el archivo tiene 30.
    let stale = [seen("escaner.pdf", 10, 1)];
    t.observe(c.at(0), &stale);
    t.observe(c.at(6), &stale);
    let key = stale[0].key.clone();
    t.probed(c.at(6), &key, Probe::Changed { size: 30, mtime_ns: 9_000_000_000 });
    assert!(!t.is_ready(c.at(6)));
    let fresh = [seen("escaner.pdf", 30, 9)];
    pass(&mut t, &c, 8, &fresh);
    assert!(!t.is_ready(c.at(8)), "vuelve a esperar quiet desde el cambio");
    pass(&mut t, &c, 12, &fresh);
    let got = t.take_ready(c.at(12), "r1").unwrap();
    assert_eq!((got[0].size, got[0].mtime()), (30, 9), "la instantánea entregada es la real");
}
