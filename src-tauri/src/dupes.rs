use sha2::{Digest, Sha256};
use std::collections::HashMap;
use crate::retry::WaitBudget;
use std::fs;
use std::io::Read;
use std::path::Path;

/// Huellas ya calculadas por (ruta, tamaño, fecha): el reporte reutiliza las de la verificación de duplicados
/// en vez de volver a leer el archivo; si el archivo cambia, la clave cambia y se recalcula.
type HashKey = (std::path::PathBuf, u64, i64);
fn cache() -> &'static std::sync::Mutex<HashMap<HashKey, [u8; 32]>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<HashMap<HashKey, [u8; 32]>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

fn cached_sha256(path: &Path, budget: Option<&WaitBudget>) -> std::io::Result<[u8; 32]> {
    let meta = fs::metadata(path)?;
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as i64);
    let key = (path.to_path_buf(), meta.len(), mtime);
    if let Some(h) = cache().lock().ok().and_then(|c| c.get(&key).copied()) {
        return Ok(h);
    }
    let h = sha256_of(path, budget)?;
    if let Ok(mut c) = cache().lock() {
        c.insert(key, h);
    }
    Ok(h)
}

/// SHA-256 del contenido en hexadecimal (minúsculas), con caché.
pub fn sha256_hex(path: &Path) -> std::io::Result<String> {
    Ok(cached_sha256(path, None)?.iter().map(|b| format!("{b:02x}")).collect())
}

fn sha256_of(path: &Path, budget: Option<&WaitBudget>) -> std::io::Result<[u8; 32]> {
    // Un archivo abierto por otro programa se reintenta 3 veces (P5) antes de rendirse.
    let mut file = crate::retry::open_read(path, None, budget)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().into())
}

/// Grupos de rutas con contenido idéntico (spec §5.11). Solo se calcula el hash de los archivos que
/// comparten tamaño con otro, para no leer de más. Los archivos que no se pueden leer se ignoran.
/// Cada grupo y la lista de grupos conservan el orden de entrada.
pub fn find_duplicates(paths: &[String]) -> Vec<Vec<String>> {
    let mut by_size: HashMap<u64, Vec<&String>> = HashMap::new();
    let mut seen = std::collections::HashSet::new();
    for p in paths {
        if !seen.insert(p) {
            continue;
        }
        if let Ok(meta) = fs::metadata(p) {
            by_size.entry(meta.len()).or_default().push(p);
        }
    }
    let mut groups: Vec<Vec<String>> = Vec::new();
    // Un presupuesto de espera para toda la verificación: muchos archivos en uso no suman minutos.
    let budget = WaitBudget::standard();
    for same_size in by_size.into_values().filter(|v| v.len() > 1) {
        let mut by_hash: HashMap<[u8; 32], Vec<String>> = HashMap::new();
        for p in same_size {
            if let Ok(h) = cached_sha256(Path::new(p), Some(&budget)) {
                by_hash.entry(h).or_default().push(p.clone());
            }
        }
        groups.extend(by_hash.into_values().filter(|g| g.len() > 1));
    }
    let position = |p: &String| paths.iter().position(|x| x == p).unwrap_or(usize::MAX);
    for g in &mut groups {
        g.sort_by_key(position);
    }
    groups.sort_by_key(|g| position(&g[0]));
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> String {
        let p = dir.join(name);
        fs::write(&p, bytes).unwrap();
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn groups_files_with_identical_content_in_input_order() {
        let t = tempfile::tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"%PDF contenido uno");
        let b = write(t.path(), "b.pdf", b"%PDF otro distinto!");
        let c = write(t.path(), "c.pdf", b"%PDF contenido uno");
        let d = write(t.path(), "d.pdf", b"%PDF otro distinto!");
        let e = write(t.path(), "e.pdf", b"%PDF contenido uno");
        assert_eq!(find_duplicates(&[a.clone(), b.clone(), c.clone(), d.clone(), e.clone()]), vec![vec![a, c, e], vec![b, d]]);
    }

    #[test]
    fn same_size_but_different_content_is_not_a_duplicate() {
        let t = tempfile::tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"AAAA");
        let b = write(t.path(), "b.pdf", b"AAAB");
        assert!(find_duplicates(&[a, b]).is_empty());
    }

    #[test]
    fn unique_missing_and_empty_input_give_no_groups() {
        let t = tempfile::tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"solo yo");
        let missing = t.path().join("nada.pdf").to_string_lossy().into_owned();
        assert!(find_duplicates(&[a, missing.clone(), missing]).is_empty());
        assert!(find_duplicates(&[]).is_empty());
    }

    #[test]
    fn the_same_path_listed_twice_is_not_a_content_duplicate() {
        let t = tempfile::tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"x");
        // La lista de la app ya no repite rutas; si llegara repetida, se trata como una sola.
        assert!(find_duplicates(&[a.clone(), a]).is_empty());
    }

    #[test]
    fn sha256_hex_is_the_lowercase_digest_and_follows_file_changes() {
        let t = tempfile::tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"abc");
        let p = Path::new(&a);
        assert_eq!(sha256_hex(p).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        // Mismo tamaño, otro contenido y otra fecha: la caché no debe devolver la huella vieja.
        fs::write(p, b"abd").unwrap();
        fs::File::options().write(true).open(p).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        assert_ne!(sha256_hex(p).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(sha256_hex(&t.path().join("no-existe.pdf")).is_err());
    }
}
