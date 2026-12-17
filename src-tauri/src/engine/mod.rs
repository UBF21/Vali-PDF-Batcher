use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use zeroize::{Zeroize, ZeroizeOnDrop};

pub mod classify;
pub mod features;
pub mod normalize;
pub mod normalize_update;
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

/// ¿El texto de un error del sistema o de una herramienta describe un archivo bloqueado por otro proceso (sharing/lock violation)?
pub fn lock_text(text: &str) -> bool {
    let t = text.to_lowercase();
    ["being used by another process", "sharing violation", "lock violation", "(os error 32)", "(os error 33)", "os error 32", "os error 33"].iter().any(|p| t.contains(p))
}

impl EngineError {
    /// El error viene de un archivo abierto por otro programa (reintentable: P5).
    pub fn is_lock(&self) -> bool {
        match self {
            Self::Io(Detail::Coded(m)) => m.code == "engine.detail.locked",
            Self::Io(Detail::Tool(t)) => lock_text(t),
            _ => false,
        }
    }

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

/// Rasgos de un PDF de entrada que la unión NO conserva (spec §17, riesgo R2). Medido con qpdf real (`tests/avisos_firma_xfa_capas_real.rs`):
/// una firma digital queda invalidada por cualquier reescritura, `qpdf --pages` descarta `/AcroForm /XFA` (queda el formulario AcroForm
/// de respaldo, si lo hay) y `/OCProperties` (las capas ocultas pasan a verse). Solo informa: nunca saca al documento del plan.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocFeatures {
    /// Algún campo de firma (`/FT /Sig`) tiene valor (`/V`): el documento está firmado.
    #[serde(default)]
    pub signed: bool,
    /// Formulario XFA (`/AcroForm /XFA`).
    #[serde(default)]
    pub xfa: bool,
    /// Contenido opcional (capas): `/Root /OCProperties` con al menos un grupo (`/OCGs`).
    #[serde(default)]
    pub layers: bool,
}

impl DocFeatures {
    /// Hay algo que avisar.
    pub fn any(self) -> bool {
        self.signed || self.xfa || self.layers
    }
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

/// Lo que PDFium mide de UNA página para decidir si está en blanco (spec C §2.2). No decide nada: la clasificación es de `blank::classify`.
#[derive(Debug, Clone, PartialEq)]
pub struct PageBlankness {
    /// Número de página (desde 1).
    pub page: u32,
    /// Objetos de contenido de la página (texto, trazados, imágenes…).
    pub object_count: u32,
    /// Anotaciones de la página (enlaces, notas, sellos…), campos de formulario incluidos.
    pub annots: u32,
    /// Campos de formulario (anotaciones de tipo «widget»); también cuentan en `annots`.
    pub form_fields: u32,
    /// Hay texto con algún carácter visible o trazados (vectoriales): contenido que no es solo una imagen.
    pub has_vector: bool,
    /// Proporción de tinta (0–1) del dibujo a baja resolución; `None` si no hizo falta dibujarla (sin objetos ni anotaciones).
    pub gray_ink: Option<f64>,
}

/// Cifrado del archivo según qpdf.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncryptionInfo {
    /// Algoritmo legible («AES-256», «AES-128», «RC4 de 128 bits», «RC4 de 40 bits»); `None` si qpdf no lo da.
    pub label: Option<String>,
}

pub trait PdfReader: Send + Sync {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError>;

    /// Como `inspect`, y además los rasgos que la unión no conserva (firma, XFA, capas) en la MISMA apertura del documento.
    /// Los dobles de prueba sin motor no detectan nada.
    fn inspect_full(&self, path: &Path, password: Option<&str>) -> Result<(Inspected, DocFeatures), EngineError> {
        self.inspect(path, password).map(|i| (i, DocFeatures::default()))
    }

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

    /// Mide `count` páginas consecutivas desde `first` (1-based) para la detección de páginas en blanco, una a una y sin abrir
    /// más que el documento. Las que se piden fuera del documento se omiten sin error. Los dobles de prueba sin motor no lo soportan.
    fn page_blankness(&self, path: &Path, password: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
        let _ = (path, password, first, count);
        Err(EngineError::Io(Detail::new("readerNoBlank")))
    }

    /// Tamaño `(ancho, alto)` en puntos de TODAS las páginas, tras `/Rotate` y `CropBox` (solo cajas: no dibuja nada). Spec F §3.3.
    fn page_sizes(&self, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
        let _ = (path, password);
        Err(EngineError::Io(Detail::new("readerNoDetails")))
    }

    /// Dibuja la página `page` (1-based) con `width` píxeles de ancho (miniaturas de la hoja de páginas en blanco).
    fn render_page(&self, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
        let _ = (path, password, page, width);
        Err(EngineError::Io(Detail::new("readerNoRender")))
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

    /// Dibuja cada página de `pages` (1-based) a `width` px sin guardar nada, solo para saber si se puede (verificación completa, spec H).
    /// Devuelve la primera que falla con su error. Los dobles de prueba sin motor no lo soportan.
    fn render_pages_check(&self, path: &Path, password: Option<&str>, pages: &[u32], width: u32) -> Result<(), (u32, EngineError)> {
        let _ = (path, password, pages, width);
        Err((0, EngineError::Io(Detail::new("readerNoRender"))))
    }

    /// Texto de la página `page` (1-based), como mucho `max_chars` caracteres, para comparar el contenido con el original (spec H, nivel completo).
    fn page_text(&self, path: &Path, password: Option<&str>, page: u32, max_chars: usize) -> Result<String, EngineError> {
        let _ = (path, password, page, max_chars);
        Err(EngineError::Io(Detail::new("readerNoText")))
    }
}

impl<T: PdfReader + ?Sized> PdfReader for &T {
    fn render_pages_check(&self, path: &Path, password: Option<&str>, pages: &[u32], width: u32) -> Result<(), (u32, EngineError)> {
        (**self).render_pages_check(path, password, pages, width)
    }

    fn page_text(&self, path: &Path, password: Option<&str>, page: u32, max_chars: usize) -> Result<String, EngineError> {
        (**self).page_text(path, password, page, max_chars)
    }

    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        (**self).inspect(path, password)
    }

    fn inspect_full(&self, path: &Path, password: Option<&str>) -> Result<(Inspected, DocFeatures), EngineError> {
        (**self).inspect_full(path, password)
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

    fn page_blankness(&self, path: &Path, password: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
        (**self).page_blankness(path, password, first, count)
    }

    fn page_sizes(&self, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
        (**self).page_sizes(path, password)
    }

    fn render_page(&self, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
        (**self).render_page(path, password, page, width)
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
    /// Vacío = todas las páginas. Rangos ordenados, sin solaparse, dentro de `1..=pages` (modo dividir, páginas omitidas).
    #[serde(default)]
    pub ranges: Vec<PageRange>,
    /// Trazabilidad de una pieza generada por el plan («informe_parte2.pdf»); solo informativa.
    #[serde(default)]
    pub piece: Option<PieceInfo>,
    /// Posición original (desde 1) de un documento que «optimizar relleno» adelantó; solo para el reporte, nunca se usa como ruta.
    #[serde(default)]
    pub from_pos: Option<u32>,
    /// Páginas que la detección marcó como en blanco pero NO se omiten (acción «Marcar»): solo para la nota del reporte.
    #[serde(default)]
    pub blank_marked: Vec<u32>,
    /// Lo que el análisis detectó y la unión no conserva (firma, XFA, capas): solo para la nota del reporte.
    #[serde(default)]
    pub features: DocFeatures,
}

/// Un rango de páginas de un documento: 1-based, inclusivo, `from <= to`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageRange {
    pub from: u32,
    pub to: u32,
}

/// De qué pieza de un documento dividido viene esta entrada. Solo datos de trazabilidad (reporte, marcadores).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PieceInfo {
    /// Posición de la pieza (desde 1) y cuántas piezas tiene el documento.
    pub n: u32,
    pub total: u32,
    pub from: u32,
    pub to: u32,
    pub original_pages: u32,
    /// Peso del archivo original (el que el análisis vio y la unión comprueba); el `size` de la pieza es solo una estimación.
    #[serde(default)]
    pub original_size: u64,
}

impl MergeInput {
    /// Entrada con todas las páginas y sin metadatos (lo habitual en pruebas y herramientas).
    pub fn plain(path: impl Into<PathBuf>, password: Option<Secret>, pages: u32) -> Self {
        Self { path: path.into(), password, pages, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
    }

    /// Páginas que esta entrada aporta a la unión: la suma de sus rangos, o todas si no hay rangos.
    pub fn selected_pages(&self) -> u32 {
        if self.ranges.is_empty() {
            self.pages
        } else {
            self.ranges.iter().map(|r| r.to.saturating_sub(r.from) + 1).sum()
        }
    }

    /// Peso del archivo de origen (el del análisis o, si falta, el del disco).
    pub fn file_bytes(&self) -> u64 {
        self.size.or_else(|| std::fs::metadata(&self.path).ok().map(|m| m.len())).unwrap_or(0)
    }

    /// Lo que esta entrada aporta al PDF unido: el peso del origen repartido por páginas si solo se usan algunas (una pieza del
    /// modo dividir o páginas omitidas); el peso entero si se usan todas.
    pub fn est_bytes(&self) -> u64 {
        let all = self.file_bytes();
        if self.ranges.is_empty() || self.pages == 0 {
            return all;
        }
        u64::try_from(u128::from(all) * u128::from(self.selected_pages().min(self.pages)) / u128::from(self.pages)).unwrap_or(all)
    }

    /// Nombre del documento tal como se muestra y se reporta: el del archivo o, si es una pieza, `{nombre}_parte{n}.pdf`.
    pub fn display_name(&self) -> String {
        match self.piece {
            Some(p) => format!("{}_parte{}.pdf", self.display_stem_of_file(), p.n),
            None => self.path.file_name().map_or_else(|| self.path.display().to_string(), |n| n.to_string_lossy().into_owned()),
        }
    }

    /// Como `display_name` pero sin la extensión (el título del marcador y de la hoja índice).
    pub fn display_stem(&self) -> String {
        match self.piece {
            Some(p) => format!("{}_parte{}", self.display_stem_of_file(), p.n),
            None => self.display_stem_of_file(),
        }
    }

    fn display_stem_of_file(&self) -> String {
        self.path.file_stem().map_or_else(|| self.path.display().to_string(), |n| n.to_string_lossy().into_owned())
    }

    /// Páginas del archivo que esta entrada deja fuera (en blanco): las del archivo, o las de su pieza, que no están en `ranges`.
    pub fn omitted_pages(&self) -> Vec<u32> {
        let (from, to) = self.piece.map_or((1, self.pages), |p| (p.from, p.to));
        crate::blank::omitted_from_ranges(from, to, &self.ranges)
    }

    /// Los rangos deben estar ordenados, no solaparse y caber en `1..=pages`. Un documento sin páginas no admite rangos.
    pub fn check_ranges(&self) -> Result<(), crate::i18n::Msg> {
        let bad = || crate::i18n::Msg::new("engine.cmd.badRanges");
        let mut last = 0u32;
        for r in &self.ranges {
            if r.from < 1 || r.from > r.to || r.to > self.pages || r.from <= last {
                return Err(bad());
            }
            last = r.to;
        }
        Ok(())
    }

    /// El selector de páginas de qpdf: `1-z` sin rangos; con rangos, `1-3,5,7-z` (el último tramo llega a `z` si cubre hasta el final).
    pub fn ranges_spec(&self) -> String {
        if self.ranges.is_empty() {
            return "1-z".into();
        }
        self.ranges
            .iter()
            .map(|r| match (r.from == r.to, r.to == self.pages) {
                (true, _) => r.from.to_string(),
                (false, true) => format!("{}-z", r.from),
                (false, false) => format!("{}-{}", r.from, r.to),
            })
            .collect::<Vec<_>>()
            .join(",")
    }
}

impl fmt::Debug for MergeInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MergeInput")
            .field("path", &self.path)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("pages", &self.pages)
            .field("ranges", &self.ranges)
            .finish()
    }
}

/// Cifrado de salida (spec D). Solo estructura: las claves viajan como `Secret` y nunca se imprimen ni se serializan de vuelta.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptSpec {
    /// Clave de apertura (puede faltar si solo hay clave de permisos).
    #[serde(default)]
    pub user: Option<Secret>,
    /// Clave de permisos (si falta, qpdf usa la de apertura).
    #[serde(default)]
    pub owner: Option<Secret>,
    #[serde(default)]
    pub print: bool,
    #[serde(default)]
    pub copy: bool,
    #[serde(default)]
    pub modify: bool,
    #[serde(default)]
    pub annotate: bool,
    #[serde(default)]
    pub assemble: bool,
}

impl fmt::Debug for EncryptSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EncryptSpec")
            .field("user", &self.user.as_ref().map(|_| "<redacted>"))
            .field("owner", &self.owner.as_ref().map(|_| "<redacted>"))
            .field("print", &self.print)
            .field("copy", &self.copy)
            .field("modify", &self.modify)
            .field("annotate", &self.annotate)
            .field("assemble", &self.assemble)
            .finish()
    }
}

/// Tamaño de página al que normalizar (spec F).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PageTarget {
    A4,
    Letter,
    /// El tamaño de la primera página del lote.
    First,
    /// Puntos (1 pt = 1/72 pulgada).
    Custom { w: f64, h: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FitMode {
    Fit,
    Fill,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizeSpec {
    pub target: PageTarget,
    pub mode: FitMode,
    #[serde(default)]
    pub keep_orientation: bool,
}

/// Cuánto se verifica cada lote sellado (spec H).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VerifyLevel {
    #[default]
    Fast,
    Standard,
    Full,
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

    /// Normaliza el tamaño de TODAS las páginas de `pdf` (ya unido y sin cifrar: la unión lo descifró) según `spec`, EN SU SITIO, y devuelve
    /// cuántas páginas trató. `spec.target` debe ser concreto (`A4`, `Letter` o `Custom`): `First` lo resuelve quien llama. Un lote cuyas
    /// páginas ya cumplen devuelve 0 sin reescribir nada. El doble de pruebas no hace nada.
    fn normalize_pages(&self, pdf: &Path, spec: &NormalizeSpec, cancel: &AtomicBool) -> Result<u32, EngineError> {
        let _ = (pdf, spec, cancel);
        Ok(0)
    }

    /// Escribe en el diccionario Info de `pdf` (ya unido, sin cifrar) las claves propias `entries` (nombre sin «/», valor)
    /// y comprueba releyendo que quedaron. El doble de pruebas no escribe nada.
    fn set_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
        let _ = (pdf, entries);
        Ok(())
    }

    /// Cifra `pdf` EN SU SITIO con AES-256 según `spec` (último paso de postproceso, spec D). Un motor que no cifra devuelve error:
    /// un lote destinado a ir cifrado nunca se sella en claro. La clave no viaja nunca por la línea de comandos ni sale en un error.
    fn encrypt(&self, pdf: &Path, spec: &EncryptSpec, cancel: &AtomicBool) -> Result<(), EngineError> {
        let _ = (pdf, spec, cancel);
        Err(EngineError::Io(Detail::new("encryptUnsupported")))
    }

    /// Comprueba el archivo ya cifrado: con la clave abre y tiene `pages` páginas; sin la clave no abre (si hay clave de apertura).
    fn verify_encrypted(&self, pdf: &Path, spec: &EncryptSpec, pages: u32) -> Result<(), EngineError> {
        let _ = (pdf, spec, pages);
        Err(EngineError::Io(Detail::new("encryptUnsupported")))
    }

    /// Estructura del PDF según el motor (`qpdf --check`): `Ok` con las advertencias (puede ir vacío) o `Err` si está dañado.
    /// Solo lectura. Por defecto el motor no lo sabe hacer (`verifyUnsupported`): la verificación lo trata como «no disponible».
    fn check_structure(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<String>, EngineError> {
        let _ = (pdf, password);
        Err(EngineError::Io(Detail::new("verifyUnsupported")))
    }

    /// Páginas de destino (desde 1) de TODOS los marcadores del PDF, anidados incluidos, en orden de lectura; 0 = sin destino.
    fn outline_targets(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<u32>, EngineError> {
        let _ = (pdf, password);
        Err(EngineError::Io(Detail::new("verifyUnsupported")))
    }

    /// El segundo motor (PDFium) con el que se verifica; `None` si no hay (las comprobaciones que lo necesitan quedan «parciales»).
    fn verify_reader(&self) -> Option<&dyn PdfReader> {
        None
    }
}

/// Marca que el doble de pruebas añade al final de un PDF «cifrado».
pub const FAKE_ENCRYPTED_MARK: &[u8] = b"\n%%VALI-FAKE-ENCRYPTED";

/// Doble de prueba: no necesita ningún motor real.
pub struct FakeMerger;

impl PdfMerger for FakeMerger {
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        let pages: u32 = inputs.iter().map(MergeInput::selected_pages).sum();
        std::fs::write(output, format!("%PDF-1.7 fake {pages}")).map_err(|e| EngineError::Io(e.to_string().into()))?;
        Ok(pages)
    }

    /// Simula el cifrado añadiendo una marca al archivo (sin la clave: la prueba de fuga busca la clave en todo lo que sale).
    fn encrypt(&self, pdf: &Path, spec: &EncryptSpec, cancel: &AtomicBool) -> Result<(), EngineError> {
        let _ = spec;
        if cancel.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        let mut bytes = std::fs::read(pdf).map_err(|e| EngineError::Io(e.to_string().into()))?;
        bytes.extend_from_slice(FAKE_ENCRYPTED_MARK);
        std::fs::write(pdf, bytes).map_err(|e| EngineError::Io(e.to_string().into()))
    }

    fn verify_encrypted(&self, pdf: &Path, spec: &EncryptSpec, pages: u32) -> Result<(), EngineError> {
        let _ = (spec, pages);
        let bytes = std::fs::read(pdf).map_err(|e| EngineError::Io(e.to_string().into()))?;
        if bytes.ends_with(FAKE_ENCRYPTED_MARK) {
            Ok(())
        } else {
            Err(EngineError::Corrupt(Detail::new("encryptCheck")))
        }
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
            MergeInput { path: "a.pdf".into(), password: None, pages: 3, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() },
            MergeInput { path: "b.pdf".into(), password: None, pages: 4, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() },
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

    fn with_ranges(pages: u32, r: &[(u32, u32)]) -> MergeInput {
        let mut i = MergeInput::plain("a.pdf", None, pages);
        i.ranges = r.iter().map(|&(from, to)| PageRange { from, to }).collect();
        i
    }

    #[test]
    fn ranges_spec_keeps_the_whole_document_selector_when_there_are_no_ranges() {
        assert_eq!(MergeInput::plain("a.pdf", None, 9).ranges_spec(), "1-z");
        assert_eq!(MergeInput::plain("a.pdf", None, 9).selected_pages(), 9);
    }

    #[test]
    fn ranges_spec_and_selected_pages_follow_the_ranges() {
        let i = with_ranges(10, &[(1, 3), (5, 5), (7, 10)]);
        assert_eq!(i.ranges_spec(), "1-3,5,7-z");
        assert_eq!(i.selected_pages(), 8);
        assert_eq!(with_ranges(100, &[(1, 40)]).ranges_spec(), "1-40");
        assert_eq!(with_ranges(100, &[(41, 100)]).ranges_spec(), "41-z");
    }

    #[test]
    fn check_ranges_rejects_unordered_overlapping_and_out_of_bounds_ranges() {
        assert!(with_ranges(10, &[]).check_ranges().is_ok());
        assert!(with_ranges(10, &[(1, 3), (4, 10)]).check_ranges().is_ok());
        for bad in [&[(0, 3)][..], &[(3, 2)], &[(1, 11)], &[(1, 5), (5, 7)], &[(5, 7), (1, 3)], &[(1, 5), (3, 4)]] {
            let e = with_ranges(10, bad).check_ranges().unwrap_err();
            assert_eq!(e.code, "engine.cmd.badRanges", "{bad:?}");
        }
        assert!(with_ranges(0, &[(1, 1)]).check_ranges().is_err());
    }

    #[test]
    fn a_request_input_without_ranges_or_piece_still_deserializes() {
        let i: MergeInput = serde_json::from_str(r#"{"path":"a.pdf","password":null,"pages":2}"#).unwrap();
        assert!(i.ranges.is_empty() && i.piece.is_none());
        let j: MergeInput = serde_json::from_str(
            r#"{"path":"a.pdf","pages":9,"ranges":[{"from":1,"to":3}],"piece":{"n":1,"total":3,"from":1,"to":3,"originalPages":9}}"#,
        )
        .unwrap();
        assert_eq!((j.selected_pages(), j.piece.map(|p| p.total)), (3, Some(3)));
    }

    #[test]
    fn encrypt_spec_debug_never_prints_the_keys() {
        let e: EncryptSpec = serde_json::from_str(r#"{"user":"clave-e2e-u","owner":"clave-e2e-o","print":true}"#).unwrap();
        let d = format!("{e:?}");
        assert!(!d.contains("clave-e2e"), "{d}");
        assert!(d.contains("<redacted>"));
    }

    #[test]
    fn merge_input_debug_redacts_password() {
        let input = MergeInput { path: "a.pdf".into(), password: Some("s3cr3t".into()), pages: 1, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
        let d = format!("{:?}", input);
        assert!(!d.contains("s3cr3t"));
        assert!(d.contains("<redacted>"));
    }
}

#[cfg(test)]
#[path = "detail_tests.rs"]
mod detail_tests;
