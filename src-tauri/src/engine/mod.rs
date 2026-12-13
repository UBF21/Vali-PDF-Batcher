use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use zeroize::{Zeroize, ZeroizeOnDrop};

pub mod pdfium;
pub mod qpdf;

/// Detalle de un fallo del motor.
///
/// - `Tool`: texto de una herramienta externa (stderr de qpdf, mensajes de PDFium o del sistema operativo). Es ajeno a la
///   aplicación y no se traduce: viaja tal cual en `{{detail}}`.
/// - `Coded`: diagnóstico escrito por la aplicación. Lleva un código del catálogo (`engine.detail.*`, frase completa con su
///   «PDF dañado:»/«Error de lectura…») y se traduce en la interfaz, en los reportes y en los avisos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Detail {
    Tool(String),
    Coded(crate::i18n::Msg),
}

impl Detail {
    /// Diagnóstico propio con el código `engine.detail.<name>`.
    pub fn new(name: &str) -> Self {
        Self::Coded(crate::i18n::Msg::new(&format!("engine.detail.{name}")))
    }

    /// Añade un parámetro (solo tiene efecto en un diagnóstico propio).
    #[must_use]
    pub fn with(mut self, k: &str, v: impl ToString) -> Self {
        if let Self::Coded(m) = self {
            self = Self::Coded(m.with(k, v));
        }
        self
    }

    /// Aplica `f` a los textos que pueden venir de fuera (el texto de la herramienta o los parámetros), p. ej. para quitar contraseñas.
    #[must_use]
    pub fn redacted(self, f: impl Fn(&str) -> String) -> Self {
        match self {
            Self::Tool(t) => Self::Tool(f(&t)),
            Self::Coded(mut m) => {
                m.params.values_mut().for_each(|v| *v = f(v));
                Self::Coded(m)
            }
        }
    }
}

impl From<&str> for Detail {
    fn from(s: &str) -> Self {
        Self::Tool(s.to_owned())
    }
}

impl From<String> for Detail {
    fn from(s: String) -> Self {
        Self::Tool(s)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    NeedsPassword,
    WrongPassword,
    Corrupt(Detail),
    Io(Detail),
    /// El usuario canceló mientras el motor trabajaba; no es un fallo del lote.
    Cancelled,
    /// El motor tardó más del tiempo permitido y se detuvo.
    Timeout(Detail),
}

impl fmt::Display for EngineError {
    /// Texto en español (idioma por defecto) para registros y pruebas; la interfaz y los reportes usan `msg()`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NeedsPassword | Self::WrongPassword | Self::Cancelled => write!(f, "{}", self.msg().render(crate::i18n::Locale::Es)),
            Self::Corrupt(d) | Self::Io(d) | Self::Timeout(d) => write!(f, "{}", self.msg_with(d).render(crate::i18n::Locale::Es)),
        }
    }
}

impl std::error::Error for EngineError {}

impl EngineError {
    /// El mismo error como mensaje con código (la interfaz y los reportes lo traducen a cualquier idioma).
    pub fn msg(&self) -> crate::i18n::Msg {
        use crate::i18n::Msg;
        match self {
            Self::NeedsPassword => Msg::new("engine.err.needsPassword"),
            Self::WrongPassword => Msg::new("engine.err.wrongPassword"),
            Self::Cancelled => Msg::new("engine.err.cancelled"),
            Self::Corrupt(d) | Self::Io(d) | Self::Timeout(d) => self.msg_with(d),
        }
    }

    fn msg_with(&self, d: &Detail) -> crate::i18n::Msg {
        use crate::i18n::Msg;
        match (self, d) {
            (_, Detail::Coded(m)) => m.clone(),
            (Self::Corrupt(_), Detail::Tool(t)) => Msg::new("engine.err.corrupt").with("detail", t),
            (Self::Io(_), Detail::Tool(t)) => Msg::new("engine.err.io").with("detail", t),
            (_, Detail::Tool(t)) => Msg::new("engine.err.timeout").with("detail", t),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Inspected {
    pub pages: u32,
}

/// Primera página de un PDF dibujada como imagen PNG (spec §5.15).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rendered {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Lo que PDFium sabe del documento y de su primera página, para el panel de detalle.
#[derive(Debug, Clone, PartialEq)]
pub struct PageInfo {
    pub pages: u32,
    /// Tamaño de la primera página en puntos (1 pt = 1/72 pulgada), ya con su rotación.
    pub width_pt: f32,
    pub height_pt: f32,
    /// Versión declarada del PDF («1.7»); `None` si el archivo no la indica.
    pub version: Option<String>,
}

/// Cifrado del archivo según qpdf.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncryptionInfo {
    /// Algoritmo legible («AES-256», «AES-128», «RC4 de 128 bits», «RC4 de 40 bits»); `None` si qpdf no lo da.
    pub label: Option<String>,
}

pub trait PdfReader: Send + Sync {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError>;

    /// Dibuja la primera página con `width` píxeles de ancho. Los dobles de prueba sin motor no lo soportan.
    fn render_first_page(&self, path: &Path, password: Option<&str>, width: u32) -> Result<Rendered, EngineError> {
        let _ = (path, password, width);
        Err(EngineError::Io(Detail::new("readerNoRender")))
    }

    /// Páginas, tamaño de la primera página y versión del PDF.
    fn page_info(&self, path: &Path, password: Option<&str>) -> Result<PageInfo, EngineError> {
        let _ = (path, password);
        Err(EngineError::Io(Detail::new("readerNoDetails")))
    }

    /// `Some` si el archivo está cifrado (con o sin contraseña dada); `None` si no lo está o no se pudo saber.
    fn encryption(&self, path: &Path, password: Option<&str>) -> Option<EncryptionInfo> {
        let _ = (path, password);
        None
    }

    /// El documento abre pero tiene restricciones de permisos (copiar, imprimir, modificar).
    fn is_restricted(&self, _path: &Path) -> bool {
        false
    }
}

impl<T: PdfReader + ?Sized> PdfReader for &T {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        (**self).inspect(path, password)
    }

    fn is_restricted(&self, path: &Path) -> bool {
        (**self).is_restricted(path)
    }

    fn render_first_page(&self, path: &Path, password: Option<&str>, width: u32) -> Result<Rendered, EngineError> {
        (**self).render_first_page(path, password, width)
    }

    fn page_info(&self, path: &Path, password: Option<&str>) -> Result<PageInfo, EngineError> {
        (**self).page_info(path, password)
    }

    fn encryption(&self, path: &Path, password: Option<&str>) -> Option<EncryptionInfo> {
        (**self).encryption(path, password)
    }
}

/// Contraseña de un PDF: no se imprime nunca y se borra de memoria al soltarla (spec §6.5).
/// Por el IPC viaja como una cadena normal.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl From<&str> for Secret {
    fn from(s: &str) -> Self {
        Self(s.to_string())
    }
}

impl From<String> for Secret {
    fn from(s: String) -> Self {
        Self(s)
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Secret(<redacted>)")
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeInput {
    pub path: PathBuf,
    pub password: Option<Secret>,
    pub pages: u32,
    /// Tamaño y fecha (segundos Unix) del archivo cuando se analizó: si cambian antes de unir, el lote
    /// falla en vez de unir un documento distinto del que se vio (spec §13). `None` = no se comprueba.
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub modified: Option<i64>,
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

/// Un marcador de lote: título y página de destino (desde 1) dentro del PDF, con sus hijos anidados.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bookmark {
    pub title: String,
    /// Página de destino desde 1; 0 = el marcador no lleva destino (solo título).
    pub page: u32,
    pub kids: Vec<Bookmark>,
    /// Si se muestra desplegado en el panel de marcadores.
    pub open: bool,
    /// Resto del destino tras la página (`/XYZ`, izquierda, arriba, zoom…); vacío = `/Fit`.
    pub view: Vec<serde_json::Value>,
}

impl Bookmark {
    /// Marcador sin hijos que lleva a la página `page`.
    pub fn at(title: impl Into<String>, page: u32) -> Self {
        Self { title: title.into(), page, kids: Vec::new(), open: false, view: Vec::new() }
    }
}

pub trait PdfMerger: Send + Sync {
    /// Une los documentos en `output` y devuelve las páginas escritas.
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError>;

    /// Como `merge`, pero un motor que lo soporte se detiene si `cancel` se activa mientras trabaja
    /// (devuelve `Cancelled`). Por defecto ignora la señal: `merge` ya no se puede interrumpir.
    fn merge_cancellable(&self, inputs: &[MergeInput], output: &Path, cancel: &AtomicBool) -> Result<u32, EngineError> {
        let _ = cancel;
        self.merge(inputs, output)
    }

    /// Escribe en `pdf` (ya unido, sin cifrar) un marcador por entrada de `marks`. El doble de pruebas no
    /// escribe nada; el motor real lo comprueba releyendo el resultado y devuelve error si no quedó como se pidió.
    fn add_bookmarks(&self, pdf: &Path, marks: &[Bookmark]) -> Result<(), EngineError> {
        let _ = (pdf, marks);
        Ok(())
    }

    /// Antepone al PDF unido `pdf` (sin cifrar) la hoja índice `sheet` y devuelve cuántas páginas añadió. Las páginas de
    /// `sheet` ya cuentan ese desplazamiento. El doble de pruebas no escribe nada y da por hecho que se añadió.
    fn add_index(&self, pdf: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
        let _ = pdf;
        Ok(crate::indexsheet::page_count(sheet.entries.len()))
    }

    /// Marcadores que ya traía el documento de origen (con las páginas de ESE documento, desde 1), para conservarlos
    /// anidados bajo el suyo (spec §8.3). Sin marcadores devuelve una lista vacía; el doble de pruebas no lee nada.
    fn source_outline(&self, input: &MergeInput) -> Result<Vec<Bookmark>, EngineError> {
        let _ = input;
        Ok(Vec::new())
    }

    /// Escribe en el diccionario Info de `pdf` (ya unido, sin cifrar) las claves propias `entries` (nombre sin «/», valor)
    /// y comprueba releyendo que quedaron. El doble de pruebas no escribe nada.
    fn set_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
        let _ = (pdf, entries);
        Ok(())
    }
}

/// Doble de prueba: no necesita ningún motor real.
pub struct FakeMerger;

impl PdfMerger for FakeMerger {
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        let pages: u32 = inputs.iter().map(|i| i.pages).sum();
        std::fs::write(output, format!("%PDF-1.7 fake {pages}")).map_err(|e| EngineError::Io(e.to_string().into()))?;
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
            MergeInput { path: "a.pdf".into(), password: None, pages: 3, size: None, modified: None },
            MergeInput { path: "b.pdf".into(), password: None, pages: 4, size: None, modified: None },
        ];
        assert_eq!(FakeMerger.merge(&inputs, &out).unwrap(), 7);
        assert!(crate::scan::is_pdf(&out));
    }

    #[test]
    fn secret_never_prints_and_is_wiped_on_demand() {
        use zeroize::Zeroize;
        let mut s = Secret::from("s3cr3t");
        assert_eq!(format!("{s:?}"), "Secret(<redacted>)");
        assert!(!format!("{s:?}").contains("s3cr3t"));
        assert_eq!(s.expose(), "s3cr3t");
        s.zeroize();
        assert_eq!(s.expose(), "", "zeroize debe borrar el contenido");
    }

    #[test]
    fn secret_serializes_as_a_plain_string_for_the_ipc() {
        let input: MergeInput = serde_json::from_str(r#"{"path":"a.pdf","password":"clave","pages":2}"#).unwrap();
        assert_eq!(input.password.as_ref().map(Secret::expose), Some("clave"));
        assert_eq!((input.size, input.modified), (None, None), "los campos nuevos son opcionales");
        let json = serde_json::to_string(&input).unwrap();
        assert!(json.contains(r#""password":"clave""#));
        let with_meta: MergeInput = serde_json::from_str(r#"{"path":"a.pdf","password":null,"pages":2,"size":10,"modified":5}"#).unwrap();
        assert_eq!((with_meta.size, with_meta.modified), (Some(10), Some(5)));
    }

    #[test]
    fn merge_input_debug_redacts_password() {
        let input = MergeInput { path: "a.pdf".into(), password: Some("s3cr3t".into()), pages: 1, size: None, modified: None };
        let d = format!("{:?}", input);
        assert!(!d.contains("s3cr3t"));
        assert!(d.contains("<redacted>"));
    }
}

#[cfg(test)]
#[path = "detail_tests.rs"]
mod detail_tests;
