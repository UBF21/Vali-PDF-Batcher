use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::{Path, PathBuf};

pub mod pdfium;
pub mod qpdf;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    NeedsPassword,
    WrongPassword,
    Corrupt(String),
    Io(String),
}

impl fmt::Display for EngineError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NeedsPassword => write!(f, "El PDF necesita contraseña"),
            Self::WrongPassword => write!(f, "Contraseña incorrecta"),
            Self::Corrupt(m) => write!(f, "PDF dañado: {m}"),
            Self::Io(m) => write!(f, "Error de lectura o escritura: {m}"),
        }
    }
}

impl std::error::Error for EngineError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Inspected {
    pub pages: u32,
}

pub trait PdfReader: Send + Sync {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError>;
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeInput {
    pub path: PathBuf,
    pub password: Option<String>,
    pub pages: u32,
}

impl fmt::Debug for MergeInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MergeInput")
            .field("path", &self.path)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("pages", &self.pages)
            .finish()
    }
}

pub trait PdfMerger: Send + Sync {
    /// Une los documentos en `output` y devuelve las páginas escritas.
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError>;
}

/// Doble de prueba: no necesita ningún motor real.
pub struct FakeMerger;

impl PdfMerger for FakeMerger {
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        let pages: u32 = inputs.iter().map(|i| i.pages).sum();
        std::fs::write(output, format!("%PDF-1.7 fake {pages}")).map_err(|e| EngineError::Io(e.to_string()))?;
        Ok(pages)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fake_merger_writes_a_pdf_and_sums_pages() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("o.pdf.part");
        let inputs = vec![
            MergeInput { path: "a.pdf".into(), password: None, pages: 3 },
            MergeInput { path: "b.pdf".into(), password: None, pages: 4 },
        ];
        assert_eq!(FakeMerger.merge(&inputs, &out).unwrap(), 7);
        assert!(crate::scan::is_pdf(&out));
    }

    #[test]
    fn merge_input_debug_redacts_password() {
        let input = MergeInput { path: "a.pdf".into(), password: Some("s3cr3t".into()), pages: 1 };
        let d = format!("{:?}", input);
        assert!(!d.contains("s3cr3t"));
        assert!(d.contains("<redacted>"));
    }
}
