//! E/S de la vigilancia: recorrer la carpeta (sin seguir enlaces ni junctions) y probar si un archivo estable se puede tomar.
//!
//! Se miran solo metadatos al recorrer (en Windows vienen con el propio listado del directorio: no se abre ningún archivo), así una
//! carpeta con miles de PDFs no se lee entera cada 2 s. La firma `%PDF-` y el bloqueo de escritura se comprueban una sola vez, cuando
//! el archivo ya cumplió la espera (`probe`).
use super::tracker::{Probe, Seen};
use crate::retry::{self, WaitBudget};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::UNIX_EPOCH;

/// `FILE_ATTRIBUTE_HIDDEN` y `FILE_ATTRIBUTE_SYSTEM`.
const ATTR_HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
/// `FILE_SHARE_READ`: abrir así falla si otro programa tiene el archivo abierto para escribir.
#[cfg(windows)]
const SHARE_READ_ONLY: u32 = 0x1;

/// Una pasada por la carpeta.
#[derive(Debug, Default)]
pub struct Listing {
    pub files: Vec<Seen>,
    /// PDFs solo en la nube (OneDrive «Archivos a petición»): no se leen (leerlos los descargaría) y se avisa una vez.
    pub cloud_only: Vec<PathBuf>,
    /// Se alcanzó el tope de entradas por pasada.
    pub overflow: bool,
}

/// Nombres que nunca se toman: temporales de Office y de descargas, y lo que no termina en `.pdf`.
pub fn is_candidate_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower.starts_with("~$") || lower.starts_with('.') {
        return false;
    }
    lower.ends_with(".pdf") && !crate::pathsafe::has_reserved_name(Path::new(name))
}

fn attributes(m: &fs::Metadata) -> u32 {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes()
    }
    #[cfg(not(windows))]
    {
        let _ = m;
        0
    }
}

fn mtime_ns(m: &fs::Metadata) -> i128 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as i128)
}

/// Estado de un recorrido.
struct Walk<'a> {
    out: Listing,
    visited: usize,
    max: usize,
    recursive: bool,
    stop: &'a AtomicBool,
}

/// Recorre `folder` (con subcarpetas si `recursive`) hasta `max` entradas. No sigue enlaces simbólicos ni junctions, ignora ocultos,
/// de sistema y temporales. Si `folder` no se puede leer, `Err` (la vigilancia se pausa).
pub fn list(folder: &Path, recursive: bool, max: usize, stop: &AtomicBool) -> std::io::Result<Listing> {
    let entries = fs::read_dir(folder)?;
    let mut w = Walk { out: Listing::default(), visited: 0, max, recursive, stop };
    w.entries(entries);
    Ok(w.out)
}

impl Walk<'_> {
    fn dir(&mut self, dir: &Path) {
        if let Ok(entries) = fs::read_dir(dir) {
            self.entries(entries);
        }
    }

    fn entries(&mut self, entries: fs::ReadDir) {
        for e in entries.flatten() {
            if self.visited >= self.max {
                self.out.overflow = true;
                return;
            }
            if self.stop.load(std::sync::atomic::Ordering::Relaxed) {
                return;
            }
            self.visited += 1;
            self.entry(&e);
        }
    }

    fn entry(&mut self, e: &fs::DirEntry) {
        // `file_type` y `metadata` de un `DirEntry` no siguen enlaces: un enlace o una junction nunca saca de la carpeta (spec §6).
        let (Ok(t), Ok(m)) = (e.file_type(), e.metadata()) else { return };
        if t.is_symlink() || attributes(&m) & ATTR_HIDDEN_OR_SYSTEM != 0 {
            return;
        }
        if t.is_dir() {
            if self.recursive {
                self.dir(&e.path());
            }
            return;
        }
        if t.is_file() && is_candidate_name(&e.file_name().to_string_lossy()) {
            self.file(e.path(), &m);
        }
    }

    fn file(&mut self, path: PathBuf, m: &fs::Metadata) {
        if crate::cloud::attrs_are_cloud_only(attributes(m)) {
            self.out.cloud_only.push(path);
            return;
        }
        let key = crate::scan::dedup_key(&path.to_string_lossy());
        self.out.files.push(Seen { key, path, size: m.len(), mtime_ns: mtime_ns(m) });
    }
}

/// Abre para lectura negando la escritura compartida: si otro programa lo está escribiendo, falla (no se toma a medias).
fn open_exclusive_read(path: &Path) -> std::io::Result<fs::File> {
    let mut o = fs::OpenOptions::new();
    o.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        o.share_mode(SHARE_READ_ONLY);
    }
    o.open(path)
}

/// ¿Se puede tomar este archivo? Su canónico debe quedar dentro de la carpeta vigilada, abrirse sin escritores (con el reintento ×3
/// por bloqueo, a cuenta de `budget`), tener el tamaño y la fecha que se vieron (`seen`) y empezar como un PDF.
pub fn probe(seen: &Seen, folder: &Path, budget: &WaitBudget, stop: &AtomicBool) -> Probe {
    let path = seen.path.as_path();
    if !crate::pathsafe::contained_in(path, folder) {
        return Probe::Reject;
    }
    // Sin poder abrirlo (en uso tras los reintentos, o borrado entre medias) vuelve a esperar; la pasada siguiente lo olvida si ya no está.
    let Ok(mut f) = retry::with_retry_budget(path, &retry::LOCK_BACKOFF, Some(stop), budget, || open_exclusive_read(path)) else {
        return Probe::Busy;
    };
    // Los metadatos del propio archivo abierto son los reales (los del listado pueden ir atrasados mientras alguien escribe).
    if let Ok(m) = f.metadata() {
        if m.len() != seen.size || mtime_ns(&m) != seen.mtime_ns {
            return Probe::Changed { size: m.len(), mtime_ns: mtime_ns(&m) };
        }
    }
    let mut buf = [0u8; 1024];
    let n = f.read(&mut buf).unwrap_or(0);
    if buf[..n].windows(5).any(|w| w == b"%PDF-") {
        Probe::Ready
    } else {
        Probe::Reject
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_pdf_y_sin_temporales_ni_reservados() {
        for ok in ["a.pdf", "Factura 1.PDF", "ñandú.pdf"] {
            assert!(is_candidate_name(ok), "{ok}");
        }
        for bad in ["~$a.pdf", "a.pdf.part", "a.tmp", "a.crdownload", "a.pdf.crdownload", ".oculto.pdf", "CON.pdf", "nul.pdf", "a.txt"] {
            assert!(!is_candidate_name(bad), "{bad}");
        }
    }

    #[test]
    fn un_archivo_abierto_para_escribir_no_se_toma_y_al_cerrarlo_si() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("a.pdf");
        fs::write(&p, b"%PDF-1.4\n").unwrap();
        let stop = AtomicBool::new(false);
        let folder = t.path().canonicalize().unwrap();
        let now = |p: &Path| {
            let m = fs::metadata(p).unwrap();
            Seen { key: String::new(), path: p.to_path_buf(), size: m.len(), mtime_ns: mtime_ns(&m) }
        };
        {
            let _writer = fs::OpenOptions::new().append(true).open(&p).unwrap();
            if cfg!(windows) {
                assert_eq!(probe(&now(&p), &folder, &WaitBudget::new(std::time::Duration::from_millis(50)), &stop), Probe::Busy);
            }
        }
        assert_eq!(probe(&now(&p), &folder, &WaitBudget::standard(), &stop), Probe::Ready);
        let stale = now(&p);
        fs::write(&p, b"no soy un pdf, y mas largo").unwrap();
        assert!(matches!(probe(&stale, &folder, &WaitBudget::standard(), &stop), Probe::Changed { size: 26, .. }), "tamaño real distinto del visto");
        assert_eq!(probe(&now(&p), &folder, &WaitBudget::standard(), &stop), Probe::Reject);
    }

    #[test]
    fn un_archivo_fuera_de_la_carpeta_se_rechaza() {
        let t = tempfile::tempdir().unwrap();
        let inner = t.path().join("dentro");
        fs::create_dir(&inner).unwrap();
        let p = t.path().join("fuera.pdf");
        fs::write(&p, b"%PDF-1.4\n").unwrap();
        let seen = Seen { key: String::new(), path: p.clone(), size: 9, mtime_ns: 0 };
        assert_eq!(probe(&seen, &inner, &WaitBudget::standard(), &AtomicBool::new(false)), Probe::Reject);
    }

    #[test]
    fn el_recorrido_respeta_subcarpetas_ocultos_y_el_tope() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir(t.path().join("sub")).unwrap();
        for n in ["a.pdf", "b.pdf", "c.txt", "~$x.pdf", r"sub\d.pdf"] {
            fs::write(t.path().join(n), b"%PDF-1.4").unwrap();
        }
        let stop = AtomicBool::new(false);
        let flat = list(t.path(), false, 100, &stop).unwrap();
        assert_eq!(flat.files.len(), 2);
        let deep = list(t.path(), true, 100, &stop).unwrap();
        assert_eq!(deep.files.len(), 3);
        let capped = list(t.path(), true, 2, &stop).unwrap();
        assert!(capped.overflow);
        assert!(list(&t.path().join("no-existe"), true, 100, &stop).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn los_ocultos_no_se_toman() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("oculto.pdf");
        fs::write(&p, b"%PDF-1.4").unwrap();
        let status = std::process::Command::new("attrib").arg("+H").arg(&p).status().unwrap();
        assert!(status.success());
        assert!(list(t.path(), true, 100, &AtomicBool::new(false)).unwrap().files.is_empty());
    }
}
