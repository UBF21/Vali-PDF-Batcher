use super::{EngineError, Inspected, PdfReader, Secret};
use pdfium_render::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::thread;

type Reply = Sender<Result<Inspected, EngineError>>;

struct Job {
    path: PathBuf,
    password: Option<Secret>,
    reply: Reply,
}

/// PDFium no es thread-safe: toda llamada se atiende desde un único hilo propietario.
/// La librería se enlaza y se usa íntegramente dentro de ese hilo.
pub struct PdfiumReader {
    tx: Mutex<Sender<Job>>,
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
        let (tx, rx) = channel::<Job>();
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
                for job in rx {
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
        Ok(Self { tx: Mutex::new(tx) })
    }
}

impl PdfReader for PdfiumReader {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        let (reply, rx) = channel();
        let job = Job { path: path.to_path_buf(), password: password.map(Secret::from), reply };
        self.tx
            .lock()
            .map_err(|_| EngineError::Io("lector bloqueado".into()))?
            .send(job)
            .map_err(|_| EngineError::Io("el hilo de PDFium terminó".into()))?;
        rx.recv().map_err(|_| EngineError::Io("sin respuesta de PDFium".into()))?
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
}
