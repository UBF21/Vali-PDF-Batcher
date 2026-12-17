//! Carpeta vigilada (spec G): observa una carpeta local y, cuando un conjunto de PDFs se estabiliza y llega al mínimo de documentos
//! (o vence el temporizador), lo entrega a la interfaz para que lo una con un perfil. Rust solo **observa**: la unión la hace la
//! interfaz con el mismo pipeline que la unión manual (decisión G2).
//!
//! - `tracker`: lógica pura de estabilidad (reloj inyectado, sin E/S).
//! - `listing`: recorrido de la carpeta (sin seguir enlaces) y prueba de lectura de un archivo.
//! - `worker`: hilo de sondeo cada 2 s y eventos hacia la interfaz.
//! - `commands`: comandos Tauri y estado de la app.
//!
//! Este archivo valida la configuración (spec §6): carpeta local existente que no es raíz, ni del sistema, ni de red, ni igual,
//! contenida o contenedora del destino o de «procesados»; rangos; y rechazo del cifrado de salida (nadie escribiría la clave).
pub mod commands;
pub mod listing;
pub mod tracker;
pub mod worker;

use crate::i18n::Msg;
use crate::pathsafe::{self, Kind};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Sondeo de la carpeta (decisión G1: sin dependencias nuevas, fiable con sincronizadores como OneDrive).
pub const POLL: Duration = Duration::from_secs(2);
/// Tope de entradas recorridas por pasada (spec §4: carpetas con miles de archivos).
pub const MAX_ENTRIES: usize = 20_000;
/// Reintentos de un archivo cuyo lote falló antes de dejarlo en pausa (spec §2.3 y R-G2).
pub const MAX_ATTEMPTS: u32 = 3;

/// Espera mínima de estabilidad: 5 s; en las pruebas del motor, 1 s (spec §8).
#[cfg(not(test))]
pub const MIN_QUIET: u32 = 5;
#[cfg(test)]
pub const MIN_QUIET: u32 = 1;
pub const MAX_QUIET: u32 = 600;
pub const MAX_MIN_DOCS: u32 = 1000;
pub const MAX_WAIT_MINS: u32 = 1440;

/// Configuración que la interfaz pide vigilar. `originals_dir` es la carpeta de «procesados» cuando el perfil copia o mueve los
/// originales (vacía si los deja); `encrypt_output` es la regla del perfil, que aquí se rechaza.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchConfig {
    pub folder: PathBuf,
    #[serde(default = "yes")]
    pub recursive: bool,
    pub quiet_secs: u32,
    pub min_docs: u32,
    pub max_wait_mins: u32,
    pub dest: PathBuf,
    #[serde(default)]
    pub originals_dir: Option<PathBuf>,
    #[serde(default)]
    pub encrypt_output: bool,
}

fn yes() -> bool {
    true
}

/// Huella de un archivo ya procesado (ruta, tamaño, fecha de modificación en segundos Unix, como `DocInfo.modified`).
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ProcessedKey {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
}

/// Reglas de tiempo y cantidad ya validadas.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rules {
    pub quiet: Duration,
    pub min_docs: u32,
    pub max_wait: Option<Duration>,
}

/// Configuración validada: la carpeta canónica (sin `\\?\`) y las reglas.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Validated {
    pub folder: PathBuf,
    pub recursive: bool,
    pub rules: Rules,
}

fn check_ranges(c: &WatchConfig) -> Result<Rules, Msg> {
    if !(MIN_QUIET..=MAX_QUIET).contains(&c.quiet_secs) {
        return Err(Msg::new("engine.watch.quietRange").with("min", MIN_QUIET).with("max", MAX_QUIET));
    }
    if !(1..=MAX_MIN_DOCS).contains(&c.min_docs) {
        return Err(Msg::new("engine.watch.minRange").with("max", MAX_MIN_DOCS));
    }
    if c.max_wait_mins > MAX_WAIT_MINS {
        return Err(Msg::new("engine.watch.maxWaitRange").with("max", MAX_WAIT_MINS));
    }
    let max_wait = (c.max_wait_mins > 0).then(|| Duration::from_secs(u64::from(c.max_wait_mins) * 60));
    Ok(Rules { quiet: Duration::from_secs(u64::from(c.quiet_secs)), min_docs: c.min_docs, max_wait })
}

/// La carpeta a vigilar: estructura local, existente, sin enlaces que salgan a la red; devuelve su canónico.
fn check_folder(folder: &Path) -> Result<PathBuf, Msg> {
    match pathsafe::structure_problem(folder) {
        Some(Kind::Remote) => return Err(Msg::new("engine.watch.remote")),
        Some(_) => return Err(Msg::new("engine.watch.folderInvalid")),
        None => {}
    }
    if !folder.is_dir() {
        return Err(Msg::new("engine.watch.folderGone"));
    }
    let canon = pathsafe::resolve_local(folder).map_err(|m| if m.code == "engine.cmd.linkRemote" { Msg::new("engine.watch.remote") } else { m })?;
    if is_network_drive(&canon) {
        return Err(Msg::new("engine.watch.remote"));
    }
    if canon.parent().is_none() {
        return Err(Msg::new("engine.watch.root"));
    }
    if system_folders().iter().any(|s| pathsafe::contained_in(&canon, s)) {
        return Err(Msg::new("engine.watch.system"));
    }
    Ok(canon)
}

/// Carpetas del sistema que no se vigilan (spec §6): Windows y Archivos de programa.
fn system_folders() -> Vec<PathBuf> {
    ["SystemRoot", "WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .collect()
}

/// El destino (o «procesados») ni contiene ni está dentro de la carpeta vigilada: evita volver a unir las propias salidas (R-G1).
fn check_apart(folder: &Path, other: &Path) -> Result<(), Msg> {
    if other.as_os_str().is_empty() {
        return Ok(());
    }
    if pathsafe::structure_problem(other).is_some() {
        return Err(Msg::new("engine.watch.destInvalid"));
    }
    let resolved = pathsafe::resolve_for_write(other).map_err(|_| Msg::new("engine.watch.destInvalid"))?;
    if pathsafe::contained_in(&resolved, folder) || pathsafe::contained_in(folder, &resolved) {
        return Err(Msg::new("engine.watch.sameFolder"));
    }
    Ok(())
}

/// Valida todo lo que `watch_start` recibe (spec §6). El orden da el motivo más útil primero.
pub fn validate(c: &WatchConfig) -> Result<Validated, Msg> {
    crate::encrypt::reject_for_watch(c.encrypt_output)?;
    let rules = check_ranges(c)?;
    if c.dest.as_os_str().is_empty() {
        return Err(Msg::new("engine.watch.destMissing"));
    }
    let folder = check_folder(&c.folder)?;
    check_apart(&folder, &c.dest)?;
    if let Some(dir) = &c.originals_dir {
        check_apart(&folder, dir)?;
    }
    Ok(Validated { folder, recursive: c.recursive, rules })
}

/// ¿La unidad de `path` es una unidad de red asignada (`Z:` → `\\srv\x`)? Por texto parece local: se pregunta a Windows.
#[cfg(windows)]
pub fn is_network_drive(path: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    /// `DRIVE_REMOTE` de la API de Windows.
    const DRIVE_REMOTE: u32 = 4;
    let Some(std::path::Component::Prefix(prefix)) = path.components().next() else { return false };
    let root: Vec<u16> = prefix.as_os_str().encode_wide().chain("\\".encode_utf16()).chain(std::iter::once(0)).collect();
    if root[..root.len() - 1].contains(&0) {
        return false;
    }
    // SAFETY: `root` es una cadena UTF-16 terminada en NUL, sin NUL interiores (comprobado arriba), que vive durante la llamada.
    unsafe { GetDriveTypeW(root.as_ptr()) == DRIVE_REMOTE }
}

#[cfg(not(windows))]
pub fn is_network_drive(_path: &Path) -> bool {
    false
}

#[cfg(test)]
mod tests;
