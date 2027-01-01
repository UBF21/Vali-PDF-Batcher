use super::storefile::{backup, write_atomic};
use std::fs;

#[test]
fn escribe_el_contenido_y_no_deja_temporal() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("perfiles.json");
    write_atomic(&p, "uno").unwrap();
    write_atomic(&p, "dos").unwrap();
    assert_eq!(fs::read_to_string(&p).unwrap(), "dos");
    assert!(!t.path().join("perfiles.json.tmp").exists());
}

#[test]
fn si_el_rename_falla_borra_el_temporal() {
    let t = tempfile::tempdir().unwrap();
    // El destino es una carpeta: el rename del archivo sobre ella falla.
    let p = t.path().join("perfiles.json");
    fs::create_dir(&p).unwrap();
    assert!(write_atomic(&p, "{}").is_err());
    assert!(!t.path().join("perfiles.json.tmp").exists(), "el .tmp huérfano se borró");
}

#[test]
fn si_no_se_puede_escribir_el_temporal_falla_sin_dejar_rastro() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("no-existe").join("perfiles.json");
    assert!(write_atomic(&p, "{}").is_err());
}

#[test]
fn sin_archivo_no_hay_copia() {
    let t = tempfile::tempdir().unwrap();
    assert_eq!(backup(&t.path().join("perfiles.json"), "20260101000000").unwrap(), None);
    assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0);
}

#[test]
fn la_copia_conserva_el_contenido_y_el_original() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("perfiles.json");
    fs::write(&p, "ilegible {").unwrap();
    let made = backup(&p, "20260101000000").unwrap().unwrap();
    assert_eq!(made.file_name().unwrap(), "perfiles.json.bak-20260101000000");
    assert_eq!(fs::read_to_string(&made).unwrap(), "ilegible {");
    assert_eq!(fs::read_to_string(&p).unwrap(), "ilegible {");
}

#[test]
fn no_pisa_una_copia_del_mismo_segundo() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("perfiles.json");
    fs::write(&p, "uno").unwrap();
    let a = backup(&p, "20260101000000").unwrap().unwrap();
    fs::write(&p, "dos").unwrap();
    let b = backup(&p, "20260101000000").unwrap().unwrap();
    assert_ne!(a, b);
    assert_eq!(fs::read_to_string(&a).unwrap(), "uno");
    assert_eq!(fs::read_to_string(&b).unwrap(), "dos");
}

#[test]
fn conserva_solo_las_tres_mas_recientes_y_no_toca_otros_almacenes() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("perfiles.json");
    fs::write(&p, "x").unwrap();
    let history = t.path().join("history.json.bak-20250101000000");
    fs::write(&history, "h").unwrap();
    for stamp in ["20260101000001", "20260101000002", "20260101000003", "20260101000004", "20260101000005"] {
        backup(&p, stamp).unwrap();
    }
    let mut left: Vec<String> = fs::read_dir(t.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("perfiles.json.bak-"))
        .collect();
    left.sort();
    assert_eq!(left, ["perfiles.json.bak-20260101000003", "perfiles.json.bak-20260101000004", "perfiles.json.bak-20260101000005"]);
    assert!(history.exists(), "las copias de otro almacén no se tocan");
}

#[test]
fn con_doce_copias_del_mismo_segundo_se_borran_las_antiguas_y_no_las_nuevas() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("perfiles.json");
    for i in 0..12 {
        fs::write(&p, format!("v{i}")).unwrap();
        backup(&p, "20260101000000").unwrap();
    }
    let mut left: Vec<String> = fs::read_dir(t.path())
        .unwrap()
        .map(|e| fs::read_to_string(e.unwrap().path()).unwrap())
        .filter(|c| c != "v11")
        .collect();
    left.sort();
    assert_eq!(left, ["v10", "v9"], "quedan las tres últimas (v9, v10, v11), no las de sufijo que ordena mal como texto");
}
