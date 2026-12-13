use crate::engine::{EngineError, PdfReader, Secret};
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
    // Un archivo solo en la nube no se abre: PDFium lo descargaría entero (spec §13).
    if crate::cloud::is_cloud_only(p) {
        return DocInfo { path: path.into(), name, size: meta.map_or(0, |m| m.len()), pages: None, status: DocStatus::CloudOnly, modified, created, read_only: false };
    }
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
    let read_only = status == DocStatus::Ok && reader.is_restricted(p);
    DocInfo { path: path.into(), name, size: meta.map_or(0, |m| m.len()), pages, status, modified, created, read_only }
}

/// Analiza todas las rutas, avisando tras cada una con (hechos, total).
pub fn inspect_all(
    reader: &dyn PdfReader,
    paths: &[String],
    passwords: &std::collections::HashMap<String, Secret>,
    on_progress: &mut dyn FnMut(u32, u32),
) -> Vec<DocInfo> {
    let total = paths.len() as u32;
    paths
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let doc = inspect_one(reader, p, passwords.get(p).map(Secret::expose));
            on_progress(i as u32 + 1, total);
            doc
        })
        .collect()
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
    fn inspect_all_reports_progress_after_each_file_in_order() {
        let t = tempfile::tempdir().unwrap();
        let paths = vec![file(t.path(), "ok.pdf"), file(t.path(), "roto.pdf"), file(t.path(), "cero.pdf")];
        let mut seen = Vec::new();
        let docs = inspect_all(&Fake, &paths, &std::collections::HashMap::new(), &mut |done, total| seen.push((done, total)));
        assert_eq!(seen, vec![(1, 3), (2, 3), (3, 3)]);
        assert_eq!(docs.len(), 3);
        assert_eq!(docs[1].status, DocStatus::Corrupt);
    }

    #[test]
    fn an_unreadable_file_is_not_called_damaged() {
        let t = tempfile::tempdir().unwrap();
        // El doble devuelve Io para nombres desconocidos (archivo en uso, sin permiso…).
        let d = inspect_one(&Fake, &file(t.path(), "bloqueado.pdf"), None);
        assert_eq!((d.status, d.pages), (DocStatus::Unreadable, None));
    }

    /// Lector que falla si se le pide abrir algo: un archivo solo en la nube no debe leerse (se descargaría).
    struct NeverOpens;
    impl PdfReader for NeverOpens {
        fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
            panic!("no debe abrirse un archivo solo en la nube");
        }
    }

    #[cfg(windows)]
    #[test]
    fn an_offline_placeholder_is_reported_as_cloud_only_without_opening_it() {
        let t = tempfile::tempdir().unwrap();
        let p = file(t.path(), "nube.pdf");
        let marked = std::process::Command::new("attrib").args(["+O", &p]).status().is_ok_and(|s| s.success());
        assert!(marked, "attrib +O no pudo marcar el archivo como sin conexión");
        let d = inspect_one(&NeverOpens, &p, None);
        assert_eq!((d.status, d.pages), (DocStatus::CloudOnly, None));
        assert_eq!(d.name, "nube.pdf");
        // Escanear la carpeta lo incluye (por su extensión) sin leerlo.
        assert_eq!(crate::scan::expand_paths(&[t.path().to_string_lossy().into_owned()]), vec![p.clone()]);
        // Si se cuela en un lote, se excluye con aviso en vez de descargarlo.
        let input = crate::engine::MergeInput { path: p.clone().into(), password: None, pages: 1, size: Some(8), modified: None, ranges: Vec::new(), piece: None };
        assert!(crate::merge::changed_since_analysis(&input).is_some_and(|m| m.contains("nube")));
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
