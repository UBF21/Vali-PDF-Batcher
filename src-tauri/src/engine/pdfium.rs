use super::{classify, Detail, DocFeatures, EngineError, Inspected, PageBlankness, PageInfo, PdfReader, Rendered, Secret};
use pdfium_render::prelude::*;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

/// Un PDF que cuelgue a PDFium no debe dejar el análisis esperando para siempre.
const INSPECT_TIMEOUT: Duration = Duration::from_secs(60);

type Reply = Sender<Result<(Inspected, DocFeatures), EngineError>>;

/// Marcadores de primer nivel de un PDF: título y página de destino (desde 1; 0 si no apunta a una página).
pub type Outline = Vec<(String, u32)>;

/// Trabajo arbitrario para el hilo de PDFium (dibujar, leer detalles…): se ejecuta allí y contesta por su propio canal.
type Task = Box<dyn FnOnce(&Pdfium) + Send>;

enum Msg {
    Run(Task),
    Inspect(Job),
    Bookmarks { path: PathBuf, reply: Sender<Result<Outline, EngineError>> },
}

struct Job {
    path: PathBuf,
    password: Option<Secret>,
    reply: Reply,
}

/// PDFium no es thread-safe: toda llamada se atiende desde un único hilo propietario.
/// La librería se enlaza y se usa íntegramente dentro de ese hilo.
pub struct PdfiumReader {
    tx: Mutex<Sender<Msg>>,
    timeout: Duration,
}

fn map_err(e: PdfiumError) -> EngineError {
    match e {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => EngineError::WrongPassword,
        // Por el código de `FPDF_GetLastError`, nunca por texto: el traducido va al frente y el código queda como detalle técnico.
        PdfiumError::PdfiumLibraryInternalError(internal) => {
            let code = match internal {
                PdfiumInternalError::Unknown => 1,
                PdfiumInternalError::FileError => 2,
                PdfiumInternalError::FormatError => 3,
                PdfiumInternalError::PasswordError => 4,
                PdfiumInternalError::SecurityError => 5,
                PdfiumInternalError::PageError => 6,
            };
            classify::pdfium_error(code).unwrap_or_else(|| EngineError::Corrupt(classify::pdfium_raw(code).into()))
        }
        // Error de E/S del sistema: por su código numérico (`raw_os_error`); si no se conoce, el texto del sistema como siempre.
        PdfiumError::IoError(io) => match classify::os_msg(&io) {
            Some(m) => EngineError::Io(Detail::Coded(m)),
            None => EngineError::Io(io.to_string().into()),
        },
        other => EngineError::Corrupt(format!("{other:?}").into()),
    }
}

/// Por qué no arrancó el lector de PDFium. Los textos propios se traducen por código; el detalle de la biblioteca o del
/// sistema operativo (`detail`) es ajeno a la aplicación y viaja tal cual.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InitError {
    /// `pdfium.dll` no se pudo cargar (`detail`: lo que dice la biblioteca).
    Load(String),
    /// No se pudo crear el hilo de PDFium (`detail`: el error del sistema).
    ThreadStart(String),
    /// El hilo terminó antes de avisar de que estaba listo.
    ThreadEnded,
}

impl std::fmt::Display for InitError {
    /// En español, para registros y mensajes de las pruebas; la interfaz usa `msg()`.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.msg().render(crate::i18n::Locale::Es))
    }
}

impl InitError {
    pub fn msg(&self) -> crate::i18n::Msg {
        use crate::i18n::Msg;
        match self {
            Self::Load(d) => Msg::new("engine.cmd.missingPdfium").with("detail", d),
            Self::ThreadStart(d) => Msg::new("engine.cmd.pdfiumThread").with("detail", d),
            Self::ThreadEnded => Msg::new("engine.cmd.pdfiumEnded"),
        }
    }
}

impl PdfiumReader {
    pub fn new(resource_dir: &Path) -> Result<Self, InitError> {
        let lib = Pdfium::pdfium_platform_library_name_at_path(resource_dir);
        let (tx, rx) = channel::<Msg>();
        let (ready_tx, ready_rx) = channel::<Result<(), InitError>>();
        thread::Builder::new()
            .name("pdfium".into())
            .spawn(move || {
                // Solo la pdfium.dll que empaqueta la app: sin alternativa a una del sistema o del PATH,
                // que cargaría una DLL ajena sin avisar.
                let bindings = match Pdfium::bind_to_library(lib) {
                    Ok(b) => b,
                    Err(e) => {
                        let _ = ready_tx.send(Err(InitError::Load(format!("{e:?}"))));
                        return;
                    }
                };
                let pdfium = Pdfium::new(bindings);
                let _ = ready_tx.send(Ok(()));
                for msg in rx {
                    let job = match msg {
                        Msg::Run(task) => {
                            task(&pdfium);
                            continue;
                        }
                        Msg::Inspect(job) => job,
                        Msg::Bookmarks { path, reply } => {
                            let result = pdfium.load_pdf_from_file(&path, None).map_err(map_err).map(|doc| {
                                doc.bookmarks()
                                    .iter()
                                    .map(|b| {
                                        let page = b.destination().and_then(|d| d.page_index().ok()).map_or(0, |i| u32::try_from(i + 1).unwrap_or(0));
                                        (b.title().unwrap_or_default(), page)
                                    })
                                    .collect()
                            });
                            let _ = reply.send(result);
                            continue;
                        }
                    };
                    let _ = job.reply.send(inspect_doc(&pdfium, &job.path, job.password.as_ref().map(Secret::expose)));
                }
            })
            .map_err(|e| InitError::ThreadStart(e.to_string()))?;
        ready_rx
            .recv()
            .map_err(|_| InitError::ThreadEnded)??;
        Ok(Self { tx: Mutex::new(tx), timeout: INSPECT_TIMEOUT })
    }
}

impl PdfiumReader {
    /// Ejecuta `work` en el hilo de PDFium y espera el resultado con el plazo del lector. Un pánico dentro del trabajo
    /// se convierte en error: no debe matar el hilo (y con él todo el motor).
    fn run<T: Send + 'static>(&self, work: impl FnOnce(&Pdfium) -> Result<T, EngineError> + Send + 'static) -> Result<T, EngineError> {
        let (reply, rx) = channel();
        let task: Task = Box::new(move |pdfium| {
            let result = catch_unwind(AssertUnwindSafe(|| work(pdfium))).unwrap_or_else(|_| Err(EngineError::Corrupt(Detail::new("pdfiumPanicked"))));
            let _ = reply.send(result);
        });
        self.tx
            .lock()
            .map_err(|_| EngineError::Io(Detail::new("readerLocked")))?
            .send(Msg::Run(task))
            .map_err(|_| EngineError::Io(Detail::new("pdfiumThreadEnded")))?;
        rx.recv_timeout(self.timeout)
            .map_err(|_| EngineError::Io(Detail::new("pdfiumTimeout")))?
    }
}

/// Páginas, firma y XFA en una sola apertura (lo que pide el análisis de cada documento). Las capas (que PDFium no expone) y las firmas
/// anidadas bajo `/Kids` (que no cuenta) las completa `qpdf::WithRestrictions` con `features::complete`.
fn inspect_doc(pdfium: &Pdfium, path: &Path, password: Option<&str>) -> Result<(Inspected, DocFeatures), EngineError> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    let pages = u32::try_from(doc.pages().len()).map_err(|_| EngineError::Corrupt(Detail::new("badPageCount")))?;
    Ok((Inspected { pages }, features_of(&doc)))
}

/// Firma y XFA según PDFium. `FPDF_GetSignatureCount` cuenta TODOS los campos `/FT /Sig` de primer nivel de `/AcroForm /Fields` (no los
/// anidados bajo `/Kids`: los completa `features::complete`), también los vacíos
/// (medido en `tests/avisos_firma_xfa_capas_real.rs`): firmado es que alguno tenga valor (`/V`), y eso se ve en que su `/Contents` o su
/// `/ByteRange` (que PDFium lee de `/V`) no están vacíos. `FPDF_GetFormType` mira `/AcroForm /XFA` aunque esta PDFium no ejecute XFA
/// (`pdf_enable_xfa = false`).
fn features_of(doc: &PdfDocument) -> DocFeatures {
    let xfa = doc.form().is_some_and(|f| matches!(f.form_type(), PdfFormType::XfaFull | PdfFormType::XfaForeground));
    let signed = doc.signatures().iter().any(|s| !s.bytes().is_empty() || s.byte_range().is_ok_and(|r| !r.is_empty()));
    DocFeatures { signed, xfa, layers: false }
}

/// «1.7» a partir de la versión que declara el archivo.
fn version_text(v: PdfDocumentVersion) -> Option<String> {
    let n = match v {
        PdfDocumentVersion::Unset => return None,
        PdfDocumentVersion::Pdf1_0 => 10,
        PdfDocumentVersion::Pdf1_1 => 11,
        PdfDocumentVersion::Pdf1_2 => 12,
        PdfDocumentVersion::Pdf1_3 => 13,
        PdfDocumentVersion::Pdf1_4 => 14,
        PdfDocumentVersion::Pdf1_5 => 15,
        PdfDocumentVersion::Pdf1_6 => 16,
        PdfDocumentVersion::Pdf1_7 => 17,
        PdfDocumentVersion::Pdf2_0 => 20,
        PdfDocumentVersion::Other(n) => n,
    };
    Some(format!("{}.{}", n / 10, n % 10))
}

fn render_first_page(pdfium: &Pdfium, path: &Path, password: Option<&str>, width: u32) -> Result<Rendered, EngineError> {
    use image::{codecs::png::{CompressionType, FilterType, PngEncoder}, ExtendedColorType, ImageEncoder};
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    let page = doc.pages().first().map_err(|_| EngineError::Corrupt(Detail::new("noPages")))?;
    let target = i32::try_from(width).map_err(|_| EngineError::Io(Detail::new("badThumbWidth")))?;
    let bitmap = page.render_with_config(&PdfRenderConfig::new().set_target_width(target)).map_err(map_err)?;
    // Sin canal alfa: el fondo ya es blanco y el PNG pesa menos.
    let rgb = bitmap.as_image().map_err(map_err)?.to_rgb8();
    let (w, h) = (rgb.width(), rgb.height());
    let mut png = Vec::new();
    PngEncoder::new_with_quality(&mut png, CompressionType::Default, FilterType::Adaptive)
        .write_image(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
        .map_err(|e| EngineError::Io(Detail::new("thumbEncode").with("detail", &e)))?;
    Ok(Rendered { png, width: w, height: h })
}

/// Ancho (px) al que se dibuja una página para medir su tinta: lo justo para distinguir ruido de contenido y rápido (spec C §2.2).
const BLANK_PROBE_WIDTH: i32 = 160;

fn encode_png(rgb: &image::RgbImage) -> Result<Vec<u8>, EngineError> {
    use image::{codecs::png::{CompressionType, FilterType, PngEncoder}, ExtendedColorType, ImageEncoder};
    let mut png = Vec::new();
    PngEncoder::new_with_quality(&mut png, CompressionType::Default, FilterType::Adaptive)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), ExtendedColorType::Rgb8)
        .map_err(|e| EngineError::Io(Detail::new("thumbEncode").with("detail", &e)))?;
    Ok(png)
}

/// Dibuja la página `page` (desde 1) con `width` px de ancho (con anotaciones, como la verá quien abra el PDF).
fn render_page(pdfium: &Pdfium, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    let out_of_range = || EngineError::Corrupt(Detail::new("pageOutOfRange").with("page", page));
    let index: PdfPageIndex = page.checked_sub(1).and_then(|i| PdfPageIndex::try_from(i).ok()).ok_or_else(out_of_range)?;
    let p = doc.pages().get(index).map_err(|_| out_of_range())?;
    let target = i32::try_from(width).map_err(|_| EngineError::Io(Detail::new("badThumbWidth")))?;
    let bitmap = p.render_with_config(&PdfRenderConfig::new().set_target_width(target)).map_err(map_err)?;
    let rgb = bitmap.as_image().map_err(map_err)?.to_rgb8();
    let (w, h) = (rgb.width(), rgb.height());
    Ok(Rendered { png: encode_png(&rgb)?, width: w, height: h })
}

/// Mide `count` páginas desde `first` (spec C §2.2). Sin objetos ni anotaciones no se dibuja nada (es blanca con certeza); con
/// alguno se dibuja a 160 px en gris y se mide la tinta real (con anotaciones, para decidir por lo que se ve).
fn measure_pages(pdfium: &Pdfium, path: &Path, password: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    let total = u32::try_from(doc.pages().len()).map_err(|_| EngineError::Corrupt(Detail::new("badPageCount")))?;
    let mut out = Vec::new();
    for n in first.max(1)..first.max(1).saturating_add(count) {
        if n > total {
            break;
        }
        let index: PdfPageIndex = PdfPageIndex::try_from(n - 1).map_err(|_| EngineError::Corrupt(Detail::new("badPageCount")))?;
        let page = doc.pages().get(index).map_err(map_err)?;
        let object_count = u32::try_from(page.objects().len()).unwrap_or(u32::MAX);
        let annots = page.annotations().len();
        let form_fields = page.annotations().iter().filter(|a| a.annotation_type() == PdfPageAnnotationType::Widget).count();
        let annots = u32::try_from(annots).unwrap_or(u32::MAX);
        let form_fields = u32::try_from(form_fields).unwrap_or(u32::MAX);
        let has_vector = page.objects().iter().any(|o| match o.object_type() {
            PdfPageObjectType::Path => true,
            PdfPageObjectType::Text => o.as_text_object().is_some_and(|t| t.text().chars().any(|c| !c.is_whitespace())),
            _ => false,
        });
        let gray_ink = if object_count == 0 && annots == 0 {
            None
        } else {
            let config = PdfRenderConfig::new().set_target_width(BLANK_PROBE_WIDTH).use_grayscale_rendering(true).render_annotations(true).render_form_data(true);
            let bitmap = page.render_with_config(&config).map_err(map_err)?;
            let gray = bitmap.as_image().map_err(map_err)?.to_luma8();
            Some(crate::blank::ink_ratio(gray.as_raw(), gray.width(), gray.height(), crate::blank::MARGIN_PCT))
        };
        out.push(PageBlankness { page: n, object_count, annots, form_fields, has_vector, gray_ink });
    }
    Ok(out)
}

/// Tamaño `(ancho, alto)` en puntos de cada página (spec F §3.3): PDFium ya aplica `/Rotate` y `CropBox`; no se dibuja nada.
fn sizes_of(pdfium: &Pdfium, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    Ok(doc.pages().iter().map(|p| (p.width().value, p.height().value)).collect())
}

/// Dibuja cada página de `pages` (desde 1) a `width` px y descarta el dibujo: solo interesa si PDFium puede. La primera que falla se devuelve con su número.
fn render_check(pdfium: &Pdfium, path: &Path, password: Option<&str>, pages: &[u32], width: u32) -> Result<(), (u32, EngineError)> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(|e| (0, map_err(e)))?;
    let target = i32::try_from(width).map_err(|_| (0, EngineError::Io(Detail::new("badThumbWidth"))))?;
    for &n in pages {
        let missing = || (n, EngineError::Corrupt(Detail::new("pageOutOfRange").with("page", n)));
        let index: PdfPageIndex = n.checked_sub(1).and_then(|i| PdfPageIndex::try_from(i).ok()).ok_or_else(missing)?;
        let page = doc.pages().get(index).map_err(|_| missing())?;
        page.render_with_config(&PdfRenderConfig::new().set_target_width(target)).map_err(|e| (n, map_err(e)))?;
    }
    Ok(())
}

/// Texto de la página `page` (desde 1), cortado a `max_chars` caracteres.
fn text_of(pdfium: &Pdfium, path: &Path, password: Option<&str>, page: u32, max_chars: usize) -> Result<String, EngineError> {
    let doc = pdfium.load_pdf_from_file(path, password).map_err(map_err)?;
    let missing = || EngineError::Corrupt(Detail::new("pageOutOfRange").with("page", page));
    let index: PdfPageIndex = page.checked_sub(1).and_then(|i| PdfPageIndex::try_from(i).ok()).ok_or_else(missing)?;
    let p = doc.pages().get(index).map_err(|_| missing())?;
    let text = p.text().map_err(map_err)?;
    Ok(text.all().chars().take(max_chars).collect())
}

impl PdfReader for PdfiumReader {
    fn render_pages_check(&self, path: &Path, password: Option<&str>, pages: &[u32], width: u32) -> Result<(), (u32, EngineError)> {
        let (path, password, pages) = (path.to_path_buf(), password.map(Secret::from), pages.to_vec());
        self.run(move |pdfium| Ok(render_check(pdfium, &path, password.as_ref().map(Secret::expose), &pages, width))).map_err(|e| (0, e))?
    }

    fn page_sizes(&self, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| sizes_of(pdfium, &path, password.as_ref().map(Secret::expose)))
    }

    fn page_text(&self, path: &Path, password: Option<&str>, page: u32, max_chars: usize) -> Result<String, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| text_of(pdfium, &path, password.as_ref().map(Secret::expose), page, max_chars))
    }

    fn page_blankness(&self, path: &Path, password: Option<&str>, first: u32, count: u32) -> Result<Vec<PageBlankness>, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| measure_pages(pdfium, &path, password.as_ref().map(Secret::expose), first, count))
    }

    fn render_page(&self, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| render_page(pdfium, &path, password.as_ref().map(Secret::expose), page, width))
    }

    fn render_first_page(&self, path: &Path, password: Option<&str>, width: u32) -> Result<Rendered, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| render_first_page(pdfium, &path, password.as_ref().map(Secret::expose), width))
    }

    fn page_info(&self, path: &Path, password: Option<&str>) -> Result<PageInfo, EngineError> {
        let (path, password) = (path.to_path_buf(), password.map(Secret::from));
        self.run(move |pdfium| {
            let doc = pdfium.load_pdf_from_file(&path, password.as_ref().map(Secret::expose)).map_err(map_err)?;
            let pages = u32::try_from(doc.pages().len()).map_err(|_| EngineError::Corrupt(Detail::new("badPageCount")))?;
            let (width_pt, height_pt) = match doc.pages().first() {
                Ok(p) => (p.width().value, p.height().value),
                Err(_) => (0.0, 0.0),
            };
            Ok(PageInfo { pages, width_pt, height_pt, version: version_text(doc.version()) })
        })
    }

    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        self.inspect_full(path, password).map(|(i, _)| i)
    }

    fn inspect_full(&self, path: &Path, password: Option<&str>) -> Result<(Inspected, DocFeatures), EngineError> {
        let (reply, rx) = channel();
        let job = Job { path: path.to_path_buf(), password: password.map(Secret::from), reply };
        self.tx
            .lock()
            .map_err(|_| EngineError::Io(Detail::new("readerLocked")))?
            .send(Msg::Inspect(job))
            .map_err(|_| EngineError::Io(Detail::new("pdfiumThreadEnded")))?;
        rx.recv_timeout(self.timeout)
            .map_err(|_| EngineError::Io(Detail::new("pdfiumTimeout")))?
    }
}

impl PdfiumReader {
    /// Marcadores de primer nivel del PDF según PDFium (lector independiente de qpdf, para verificar la salida).
    pub fn bookmarks(&self, path: &Path) -> Result<Outline, EngineError> {
        let (reply, rx) = channel();
        self.tx
            .lock()
            .map_err(|_| EngineError::Io(Detail::new("readerLocked")))?
            .send(Msg::Bookmarks { path: path.to_path_buf(), reply })
            .map_err(|_| EngineError::Io(Detail::new("pdfiumThreadEnded")))?;
        rx.recv_timeout(self.timeout)
            .map_err(|_| EngineError::Io(Detail::new("pdfiumTimeout")))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_fails_cleanly_when_the_library_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        // Sin pdfium.dll en el directorio indicado debe devolver Err (no entrar en pánico) aunque haya
        // otra pdfium.dll junto al ejecutable o en el PATH: la app solo usa la que empaqueta.
        let err = PdfiumReader::new(dir.path()).err().expect("no debe cargar una pdfium ajena");
        assert!(matches!(err, InitError::Load(_)), "{err:?}");
        assert_eq!(err.msg().code, "engine.cmd.missingPdfium");
    }

    #[test]
    fn an_unresponsive_pdfium_thread_gives_up_instead_of_hanging() {
        // Hilo que recibe el trabajo y nunca contesta.
        let (tx, rx) = channel::<Msg>();
        let held = thread::spawn(move || {
            let _job = rx.recv();
            thread::sleep(Duration::from_secs(3));
        });
        let reader = PdfiumReader { tx: Mutex::new(tx), timeout: Duration::from_millis(200) };
        let started = std::time::Instant::now();
        let err = reader.inspect(Path::new("a.pdf"), None).unwrap_err();
        assert!(matches!(err, EngineError::Io(_)), "{err:?}");
        assert!(started.elapsed() < Duration::from_secs(2));
        drop(held);
    }
}
