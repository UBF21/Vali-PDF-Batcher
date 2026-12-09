use std::collections::BTreeSet;
use std::fs;
use std::io::Read;
use std::path::Path;

pub fn is_pdf(path: &Path) -> bool {
    let Ok(mut f) = fs::File::open(path) else { return false };
    let mut buf = [0u8; 1024];
    let n = f.read(&mut buf).unwrap_or(0);
    buf[..n].windows(5).any(|w| w == b"%PDF-")
}

fn walk(dir: &Path, out: &mut BTreeSet<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        // `file_type` no sigue enlaces simbólicos: no se sale de la carpeta elegida.
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&p, out),
            Ok(t) if t.is_file() && is_pdf(&p) => {
                out.insert(p.to_string_lossy().into_owned());
            }
            _ => {}
        }
    }
}

pub fn expand_paths(paths: &[String]) -> Vec<String> {
    let mut out = BTreeSet::new();
    for raw in paths {
        let p = Path::new(raw);
        if p.is_dir() {
            walk(p, &mut out);
        } else if p.is_file() && is_pdf(p) {
            out.insert(raw.clone());
        }
    }
    out.into_iter().collect()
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

    #[test]
    fn missing_paths_are_ignored() {
        assert!(expand_paths(&["no/existe.pdf".into()]).is_empty());
    }
}
