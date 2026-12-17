//! Estado de una carpeta para sugerirla como destino (P2): ¿existe, es local y se puede escribir en ella?
//!
//! Solo mira: nunca crea carpetas. Para saber si se puede escribir crea y borra al instante un archivo temporal de nombre único,
//! y solo dentro de una carpeta que ya existe. La ruta pasa por `pathsafe` (sin red, dispositivos ni enlaces que salgan de la máquina).
use crate::pathsafe;
use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

/// Lo que la interfaz necesita para decidir si una carpeta recordada sigue siendo un buen destino.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirStatus {
    /// Es una carpeta (no un archivo) y existe.
    pub exists: bool,
    /// Se pudo crear (y borrar) un archivo dentro. Siempre `false` si no existe.
    pub writable: bool,
    /// La ruta es local: no es UNC, URL, dispositivo ni un enlace que lleve a la red.
    pub local: bool,
}

/// Prueba de escritura: un archivo temporal único, creado sin pisar nada y borrado enseguida.
fn can_write(dir: &Path) -> bool {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let probe = dir.join(format!(".vali-escritura-{}-{nanos}.tmp", std::process::id()));
    match fs::OpenOptions::new().write(true).create_new(true).open(crate::originals::long(&probe)) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(crate::originals::long(&probe));
            true
        }
        // Que ya exista un archivo con ese nombre es imposible en la práctica; cualquier otro error = no se puede escribir.
        Err(e) => e.kind() == ErrorKind::AlreadyExists,
    }
}

/// Estado de `path` (texto tal como lo guardó la interfaz). Una ruta vacía, relativa o remota no es local ni existe.
pub fn dir_status(path: &str) -> DirStatus {
    let text = path.trim();
    let p = Path::new(text);
    if text.is_empty() || !p.is_absolute() || pathsafe::is_remote_text(text, true) {
        return DirStatus::default();
    }
    // Un enlace en la ruta se sigue y se revalida: si el canónico sale a la red, no es local.
    let Ok(canon) = pathsafe::resolve_local(p) else {
        return DirStatus { local: !p.exists(), ..DirStatus::default() };
    };
    if !canon.is_dir() {
        return DirStatus { local: true, ..DirStatus::default() };
    }
    DirStatus { exists: true, writable: can_write(&canon), local: true }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_existing_local_folder_is_writable_and_the_probe_leaves_nothing() {
        let t = tempfile::tempdir().unwrap();
        let s = dir_status(&t.path().to_string_lossy());
        assert_eq!(s, DirStatus { exists: true, writable: true, local: true });
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_missing_folder_does_not_exist_and_is_not_created() {
        let t = tempfile::tempdir().unwrap();
        let gone = t.path().join("no-existe");
        let s = dir_status(&gone.to_string_lossy());
        assert!(!s.exists && !s.writable && s.local);
        assert!(!gone.exists());
    }

    #[test]
    fn a_file_is_not_a_folder() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a.pdf");
        fs::write(&f, b"x").unwrap();
        let s = dir_status(&f.to_string_lossy());
        assert!(!s.exists && !s.writable && s.local);
    }

    #[test]
    fn remote_relative_and_empty_paths_are_never_local() {
        for p in ["", "   ", r"\\servidor\recurso", "//servidor/recurso", r"\\.\PhysicalDrive0", r"relativa\x", "https://example.com/x"] {
            assert_eq!(dir_status(p), DirStatus::default(), "{p:?}");
        }
    }

    #[test]
    fn the_status_serializes_in_camel_case() {
        let v = serde_json::to_value(DirStatus { exists: true, writable: false, local: true }).unwrap();
        assert_eq!(v, serde_json::json!({ "exists": true, "writable": false, "local": true }));
    }
}
