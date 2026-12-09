use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;

pub fn is_pdf(path: &Path) -> bool {
    let Ok(mut f) = fs::File::open(path) else { return false };
    let mut buf = [0u8; 1024];
    let n = f.read(&mut buf).unwrap_or(0);
    buf[..n].windows(5).any(|w| w == b"%PDF-")
}

/// Clave para detectar el mismo archivo: en Windows las rutas no distinguen mayúsculas y aceptan `/` y `\`.
fn dedup_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_lowercase()
    } else {
        path.to_string()
    }
}

/// Clave normalizada -> ruta tal como se recibió (gana la primera vez que aparece).
type Found = BTreeMap<String, String>;

fn walk(dir: &Path, out: &mut Found) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        // `file_type` no sigue enlaces simbólicos: no se sale de la carpeta elegida.
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&p, out),
            Ok(t) if t.is_file() && is_pdf(&p) => {
                let s = p.to_string_lossy().into_owned();
                out.entry(dedup_key(&s)).or_insert(s);
            }
            _ => {}
        }
    }
}

pub fn expand_paths(paths: &[String]) -> Vec<String> {
    let mut out = Found::new();
    for raw in paths {
        let p = Path::new(raw);
        if p.is_dir() {
            walk(p, &mut out);
        } else if p.is_file() && is_pdf(p) {
            out.entry(dedup_key(raw)).or_insert_with(|| raw.clone());
        }
    }
    out.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> String {
        let p = dir.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn detects_by_signature_not_extension() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "sin_extension", b"%PDF-1.7\n...");
        let b = write(t.path(), "falso.pdf", b"no soy un pdf");
        assert!(is_pdf(Path::new(&a)));
        assert!(!is_pdf(Path::new(&b)));
    }

    #[test]
    fn signature_may_follow_a_short_header() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "x.pdf", b"\xEF\xBB\xBF\n%PDF-1.4");
        assert!(is_pdf(Path::new(&a)));
    }

    #[test]
    fn expands_folders_recursively_and_dedups() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"%PDF-1.4");
        write(t.path(), "sub/b.pdf", b"%PDF-1.4");
        write(t.path(), "sub/nota.txt", b"hola");
        let got = expand_paths(&[t.path().to_string_lossy().into_owned(), a.clone()]);
        assert_eq!(got.len(), 2);
        assert!(got.contains(&a));
        assert!(got.iter().any(|p| p.ends_with("b.pdf")));
    }

    #[cfg(windows)]
    #[test]
    fn the_same_file_with_another_case_or_separator_is_not_listed_twice() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "Informe.PDF", b"%PDF-1.4");
        let upper = a.to_uppercase();
        let slashes = a.replace('\\', "/");
        let got = expand_paths(&[a.clone(), upper, slashes]);
        assert_eq!(got, vec![a], "el mismo archivo se añadió varias veces");
    }

    #[test]
    fn missing_paths_are_ignored() {
        assert!(expand_paths(&["no/existe.pdf".into()]).is_empty());
    }
}
