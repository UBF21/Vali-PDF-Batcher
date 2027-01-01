//! Archivos de los almacenes (`<nombre>.json` en la carpeta de datos): escritura atómica y copia de seguridad previa.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Copias de seguridad que se conservan por almacén (las más recientes).
pub const KEEP_BACKUPS: usize = 3;

fn write_synced(path: &Path, text: &str) -> io::Result<()> {
    let mut f = File::create(path)?;
    f.write_all(text.as_bytes())?;
    f.sync_all()
}

/// Escribe `text` en `path` sin dejar nunca un archivo a medias: `.tmp` sincronizado a disco y `rename`. Si algo falla, el `.tmp` se borra.
pub fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    let res = write_synced(&tmp, text).and_then(|()| fs::rename(&tmp, path));
    if res.is_err() && tmp.exists() {
        if let Err(e) = fs::remove_file(&tmp) {
            eprintln!("no se pudo borrar el temporal {}: {e}", tmp.display());
        }
    }
    res
}

fn backup_prefix(path: &Path) -> String {
    format!("{}.bak-", path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())
}

fn copy_into(src: &Path, out: &mut File) -> io::Result<()> {
    let mut input = File::open(src)?;
    io::copy(&mut input, out)?;
    out.sync_all()
}

/// Copia sin pisar nada: si el nombre ya existe (dos copias en el mismo segundo) añade `-2`, `-3`…
fn copy_new(src: &Path, base: &Path) -> io::Result<PathBuf> {
    let mut n = 1u32;
    loop {
        let target = if n == 1 { base.to_path_buf() } else { PathBuf::from(format!("{}-{n}", base.display())) };
        match OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(mut out) => {
                if let Err(e) = copy_into(src, &mut out) {
                    drop(out);
                    if let Err(r) = fs::remove_file(&target) {
                        eprintln!("no se pudo borrar la copia incompleta {}: {r}", target.display());
                    }
                    return Err(e);
                }
                return Ok(target);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Deja solo las `keep` copias más recientes de `path` (el sello AAAAMMDDhhmmss ordena por nombre).
fn prune(path: &Path, keep: usize) -> io::Result<()> {
    let Some(dir) = path.parent() else { return Ok(()) };
    let prefix = backup_prefix(path);
    let mut found: Vec<String> = fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.file_name().to_string_lossy().into_owned()))
        .filter(|n| n.starts_with(&prefix))
        .collect();
    found.sort_unstable_by(|a, b| b.cmp(a));
    found.iter().skip(keep).try_for_each(|n| fs::remove_file(dir.join(n)))
}

/// Copia `path` a `<archivo>.bak-<sello>` si existe. `Ok(None)` si no hay nada que copiar. Conserva solo las `KEEP_BACKUPS` más recientes.
pub fn backup(path: &Path, stamp: &str) -> io::Result<Option<PathBuf>> {
    if !path.is_file() {
        return Ok(None);
    }
    let base = PathBuf::from(format!("{}{stamp}", path.with_file_name(backup_prefix(path)).display()));
    let made = copy_new(path, &base)?;
    prune(path, KEEP_BACKUPS)?;
    Ok(Some(made))
}
