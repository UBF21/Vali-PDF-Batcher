use super::{EngineError, Inspected, PdfReader, Secret};
use pdfium_render::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

/// Un PDF que cuelgue a PDFium no debe dejar el análisis esperando para siempre.
const INSPECT_TIMEOUT: Duration = Duration::from_secs(60);

type Reply = Sender<Result<Inspected, EngineError>>;

/// Marcadores de primer nivel de un PDF: título y página de destino (desde 1; 0 si no apunta a una página).
pub type Outline = Vec<(String, u32)>;

enum Msg {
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
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::FormatError) => {
            EngineError::Corrupt("formato inválido".into())
        }
        PdfiumError::IoError(io) => EngineError::Io(io.to_string()),
        other => EngineError::Corrupt(format!("{other:?}")),
    }
}

impl PdfiumReader {
    pub fn new(resource_dir: &Path) -> Result<Self, String> {
        let lib = Pdfium::pdfium_platform_library_name_at_path(resource_dir);
        let (tx, rx) = channel::<Msg>();
        let (ready_tx, ready_rx) = channel::<Result<(), String>>();
        thread::Builder::new()
            .name("pdfium".into())
            .spawn(move || {
                // Solo la pdfium.dll que empaqueta la app: sin alternativa a una del sistema o del PATH,
                // que cargaría una DLL ajena sin avisar.
                let bindings = match Pdfium::bind_to_library(lib) {
                    Ok(b) => b,
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("No se pudo cargar pdfium.dll: {e:?}")));
                        return;
                    }
                };
                let pdfium = Pdfium::new(bindings);
                let _ = ready_tx.send(Ok(()));
                for msg in rx {
                    let job = match msg {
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
                    let result = pdfium
                        .load_pdf_from_file(&job.path, job.password.as_ref().map(Secret::expose))
                        .map_err(map_err)
                        .and_then(|doc| {
                            u32::try_from(doc.pages().len())
                                .map(|pages| Inspected { pages })
                                .map_err(|_| EngineError::Corrupt("número de páginas inválido".into()))
                        });
                    let _ = job.reply.send(result);
                }
            })
            .map_err(|e| format!("No se pudo iniciar el hilo de PDFium: {e}"))?;
        ready_rx
            .recv()
            .map_err(|_| "El hilo de PDFium terminó antes de iniciar".to_string())??;
        Ok(Self { tx: Mutex::new(tx), timeout: INSPECT_TIMEOUT })
    }
}

impl PdfReader for PdfiumReader {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        let (reply, rx) = channel();
        let job = Job { path: path.to_path_buf(), password: password.map(Secret::from), reply };
        self.tx
            .lock()
            .map_err(|_| EngineError::Io("lector bloqueado".into()))?
            .send(Msg::Inspect(job))
            .map_err(|_| EngineError::Io("el hilo de PDFium terminó".into()))?;
        rx.recv_timeout(self.timeout)
            .map_err(|_| EngineError::Io("PDFium no respondió a tiempo".into()))?
    }
}

impl PdfiumReader {
    /// Marcadores de primer nivel del PDF según PDFium (lector independiente de qpdf, para verificar la salida).
    pub fn bookmarks(&self, path: &Path) -> Result<Outline, EngineError> {
        let (reply, rx) = channel();
        self.tx
            .lock()
            .map_err(|_| EngineError::Io("lector bloqueado".into()))?
            .send(Msg::Bookmarks { path: path.to_path_buf(), reply })
            .map_err(|_| EngineError::Io("el hilo de PDFium terminó".into()))?;
        rx.recv_timeout(self.timeout)
            .map_err(|_| EngineError::Io("PDFium no respondió a tiempo".into()))?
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
        assert!(err.contains("pdfium.dll"), "{err}");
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
