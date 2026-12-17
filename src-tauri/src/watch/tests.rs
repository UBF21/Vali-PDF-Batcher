//! Validación de la configuración de la vigilancia (spec G §6) con carpetas reales.
use super::*;
use std::fs;

fn config(folder: &Path, dest: &Path) -> WatchConfig {
    WatchConfig {
        folder: folder.to_path_buf(),
        recursive: true,
        quiet_secs: 5,
        min_docs: 5,
        max_wait_mins: 30,
        dest: dest.to_path_buf(),
        originals_dir: None,
        encrypt_output: false,
    }
}

fn code(r: Result<Validated, Msg>) -> String {
    r.map(|_| String::new()).unwrap_or_else(|m| m.code)
}

/// Carpeta vigilada y destino hermanos dentro de un temporal.
fn pair() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let t = tempfile::tempdir().unwrap();
    let inbox = t.path().join("entrada");
    fs::create_dir(&inbox).unwrap();
    let dest = t.path().join("salida");
    (t, inbox, dest)
}

#[test]
fn una_configuracion_valida_devuelve_la_carpeta_canonica_y_las_reglas() {
    let (_t, inbox, dest) = pair();
    let v = validate(&config(&inbox, &dest)).unwrap();
    assert_eq!(v.folder, pathsafe::strip_verbatim(inbox.canonicalize().unwrap()));
    assert_eq!(v.rules, Rules { quiet: Duration::from_secs(5), min_docs: 5, max_wait: Some(Duration::from_secs(1800)) });
    let mut off = config(&inbox, &dest);
    off.max_wait_mins = 0;
    assert_eq!(validate(&off).unwrap().rules.max_wait, None, "0 = temporizador apagado");
}

#[test]
fn los_rangos_se_validan() {
    let (_t, inbox, dest) = pair();
    type Edit = fn(&mut WatchConfig);
    let cases: [(Edit, &str); 5] = [
        (|c| c.quiet_secs = 0, "engine.watch.quietRange"),
        (|c| c.quiet_secs = 601, "engine.watch.quietRange"),
        (|c| c.min_docs = 0, "engine.watch.minRange"),
        (|c| c.min_docs = 1001, "engine.watch.minRange"),
        (|c| c.max_wait_mins = 1441, "engine.watch.maxWaitRange"),
    ];
    for (edit, want) in cases {
        let mut c = config(&inbox, &dest);
        edit(&mut c);
        assert_eq!(code(validate(&c)), want);
    }
}

#[test]
fn el_cifrado_de_salida_se_rechaza_antes_que_nada() {
    let (_t, inbox, dest) = pair();
    let mut c = config(&inbox, &dest);
    c.encrypt_output = true;
    assert_eq!(code(validate(&c)), "engine.encrypt.watchRejected");
}

#[test]
fn red_relativas_inexistentes_raiz_y_sistema_se_rechazan() {
    let (_t, inbox, dest) = pair();
    let cases = [
        (PathBuf::from(r"\\srv-e2e\comparte\entrada"), "engine.watch.remote"),
        (PathBuf::from("//srv-e2e/comparte/entrada"), "engine.watch.remote"),
        (PathBuf::from(r"\\?\UNC\srv-e2e\comparte"), "engine.watch.remote"),
        (PathBuf::from("relativa"), "engine.watch.folderInvalid"),
        (PathBuf::from(r"C:\x\CON"), "engine.watch.folderInvalid"),
        (inbox.join("no-existe"), "engine.watch.folderGone"),
    ];
    for (folder, want) in cases {
        assert_eq!(code(validate(&config(&folder, &dest))), want, "{}", folder.display());
    }
    if cfg!(windows) {
        let drive_root = PathBuf::from(format!("{}\\", std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())));
        assert_eq!(code(validate(&config(&drive_root, &dest))), "engine.watch.root");
        let windir = PathBuf::from(std::env::var("WINDIR").unwrap());
        assert_eq!(code(validate(&config(&windir, &dest))), "engine.watch.system");
        assert_eq!(code(validate(&config(&windir.join("System32"), &dest))), "engine.watch.system");
        let program_files = PathBuf::from(std::env::var("ProgramFiles").unwrap());
        assert_eq!(code(validate(&config(&program_files, &dest))), "engine.watch.system");
    }
}

#[test]
fn destino_y_procesados_no_pueden_tocar_la_carpeta_vigilada() {
    let (_t, inbox, dest) = pair();
    let mut missing = config(&inbox, &dest);
    missing.dest = PathBuf::new();
    assert_eq!(code(validate(&missing)), "engine.watch.destMissing");
    for bad in [inbox.clone(), inbox.join("Unidos"), inbox.join("a").join("b"), inbox.parent().unwrap().to_path_buf()] {
        assert_eq!(code(validate(&config(&inbox, &bad))), "engine.watch.sameFolder", "destino {}", bad.display());
    }
    let mut c = config(&inbox, &dest);
    c.originals_dir = Some(inbox.join("Procesados"));
    assert_eq!(code(validate(&c)), "engine.watch.sameFolder", "procesados dentro de la vigilada");
    c.originals_dir = Some(dest.join("Procesados"));
    assert!(validate(&c).is_ok(), "procesados dentro del destino, fuera de la vigilada");
    let mut upper = config(&inbox, &dest);
    upper.dest = PathBuf::from(inbox.to_string_lossy().to_uppercase()).join("x");
    assert_eq!(code(validate(&upper)), "engine.watch.sameFolder", "sin distinguir mayúsculas");
}

/// Crea una junction (no pide privilegios); `false` si el sistema no deja (se salta con motivo).
#[cfg(windows)]
fn junction(link: &Path, target: &Path) -> bool {
    std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output().is_ok_and(|o| o.status.success())
}

#[cfg(windows)]
#[test]
fn una_junction_local_se_resuelve_y_no_sirve_para_colar_el_destino_dentro() {
    let (t, inbox, _dest) = pair();
    let link = t.path().join("atajo");
    if !junction(&link, &inbox) {
        eprintln!("SALTADA: no se pudo crear la junction (mklink /J)");
        return;
    }
    let v = validate(&config(&link, &t.path().join("salida"))).unwrap();
    assert_eq!(v.folder, pathsafe::strip_verbatim(inbox.canonicalize().unwrap()), "se vigila el destino real de la junction");
    // El destino escrito a través de la junction cae dentro de la carpeta real: se rechaza.
    assert_eq!(code(validate(&config(&inbox, &link.join("Unidos")))), "engine.watch.sameFolder");
}

#[cfg(windows)]
#[test]
fn una_junction_dentro_de_la_carpeta_no_se_sigue_al_recorrer() {
    let (t, inbox, _dest) = pair();
    let outside = t.path().join("fuera");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("ajeno.pdf"), b"%PDF-1.4").unwrap();
    fs::write(inbox.join("propio.pdf"), b"%PDF-1.4").unwrap();
    if !junction(&inbox.join("salto"), &outside) {
        eprintln!("SALTADA: no se pudo crear la junction (mklink /J)");
        return;
    }
    let got = listing::list(&inbox, true, 100, &std::sync::atomic::AtomicBool::new(false)).unwrap();
    let names: Vec<_> = got.files.iter().map(|s| s.path.file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert_eq!(names, vec!["propio.pdf"]);
}

#[test]
fn la_configuracion_llega_en_camel_case_y_recursive_es_si_por_defecto() {
    let json = serde_json::json!({ "folder": "C:/entrada", "quietSecs": 30, "minDocs": 5, "maxWaitMins": 30, "dest": "C:/salida" });
    let c: WatchConfig = serde_json::from_value(json).unwrap();
    assert!(c.recursive && !c.encrypt_output && c.originals_dir.is_none());
}
