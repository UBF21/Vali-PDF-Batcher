use crate::engine::{EngineError, PdfReader};
use crate::models::{DocInfo, DocStatus};
use std::fs;
use std::path::Path;

pub fn inspect_one(reader: &dyn PdfReader, path: &str, password: Option<&str>) -> DocInfo {
    let p = Path::new(path);
    let meta = fs::metadata(p).ok();
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.into());
    let modified = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    let created = meta
        .as_ref()
        .and_then(|m| m.created().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    let (status, pages) = match reader.inspect(p, password) {
        Ok(i) if i.pages == 0 => (DocStatus::ZeroPages, Some(0)),
        Ok(i) => (DocStatus::Ok, Some(i.pages)),
        // PDFium usa el mismo error para «falta clave» y «clave mala»: lo distingue haber dado clave.
        Err(EngineError::NeedsPassword | EngineError::WrongPassword) => (
            if password.is_some() { DocStatus::WrongPassword } else { DocStatus::NeedsPassword },
            None,
        ),
        Err(EngineError::Io(_)) => (DocStatus::Unreadable, None),
        Err(_) => (DocStatus::Corrupt, None),
    };
    DocInfo { path: path.into(), name, size: meta.map_or(0, |m| m.len()), pages, status, modified, created }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Inspected;

    struct Fake;
    impl PdfReader for Fake {
        fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
            match path.file_name().and_then(|n| n.to_str()) {
                Some("ok.pdf") => Ok(Inspected { pages: 12 }),
                Some("cero.pdf") => Ok(Inspected { pages: 0 }),
                Some("roto.pdf") => Err(EngineError::Corrupt("x".into())),
                Some("cifrado.pdf") => match password {
                    None => Err(EngineError::WrongPassword), // PDFium no distingue; el análisis sí
                    Some("buena") => Ok(Inspected { pages: 7 }),
                    Some(_) => Err(EngineError::WrongPassword),
                },
                _ => Err(EngineError::Io("?".into())),
            }
        }
    }

    fn file(dir: &Path, name: &str) -> String {
        let p = dir.join(name);
        fs::write(&p, b"%PDF-1.4").unwrap();
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn an_unreadable_file_is_not_called_damaged() {
        let t = tempfile::tempdir().unwrap();
        // El doble devuelve Io para nombres desconocidos (archivo en uso, sin permiso…).
        let d = inspect_one(&Fake, &file(t.path(), "bloqueado.pdf"), None);
        assert_eq!((d.status, d.pages), (DocStatus::Unreadable, None));
    }

    #[test]
    fn classifies_each_case() {
        let t = tempfile::tempdir().unwrap();
        let ok = inspect_one(&Fake, &file(t.path(), "ok.pdf"), None);
        assert_eq!((ok.status, ok.pages), (DocStatus::Ok, Some(12)));
        assert_eq!(inspect_one(&Fake, &file(t.path(), "cero.pdf"), None).status, DocStatus::ZeroPages);
        assert_eq!(inspect_one(&Fake, &file(t.path(), "roto.pdf"), None).status, DocStatus::Corrupt);
        let enc = file(t.path(), "cifrado.pdf");
        assert_eq!(inspect_one(&Fake, &enc, None).status, DocStatus::NeedsPassword);
        assert_eq!(inspect_one(&Fake, &enc, Some("mala")).status, DocStatus::WrongPassword);
        let good = inspect_one(&Fake, &enc, Some("buena"));
        assert_eq!((good.status, good.pages), (DocStatus::Ok, Some(7)));
    }
}
