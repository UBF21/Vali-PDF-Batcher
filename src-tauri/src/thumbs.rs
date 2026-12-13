//! Miniaturas de la primera página y detalle del documento (spec §5.15).
//!
//! La miniatura se dibuja con PDFium (hilo propietario del motor) y se guarda como PNG en una caché de disco
//! (`app_data_dir/thumbs`) con expulsión LRU (spec §12.6). Reglas de la caché:
//!
//! * La clave es sha256(versión, ruta, tamaño, fecha de modificación en ns, ancho): si el archivo cambia, la
//!   entrada vieja deja de usarse (queda huérfana y la expulsión LRU la retira).
//! * Escritura atómica: se escribe un `.tmp` único y se renombra; nunca se lee un archivo a medias.
//! * Tolerante a corrupción: una entrada que no es un PNG completo se borra y se vuelve a dibujar.
//! * **Los PDFs cifrados no se cachean en disco**: una miniatura de un documento desbloqueado sería legible sin
//!   contraseña. La contraseña nunca entra en la clave ni se escribe. Quien llama la pasa solo para esos documentos.
use crate::engine::{EncryptionInfo, EngineError, PageInfo, PdfReader};
use crate::originals::long;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Ancho mínimo y máximo que se dibuja: la lista pide 120, la rejilla 240 y la ampliada hasta 900.
pub const MIN_WIDTH: u32 = 96;
pub const MAX_WIDTH: u32 = 1200;
/// Tope de la caché en disco (spec §12.6).
pub const DEFAULT_LIMIT: u64 = 500 * 1024 * 1024;
/// Cambia si cambia el aspecto del dibujo (así las entradas viejas dejan de coincidir).
const KEY_VERSION: &str = "v1";

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
/// Último fragmento de todo PNG completo: longitud 0, «IEND» y su CRC.
const PNG_IEND: [u8; 12] = [0, 0, 0, 0, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82];

/// ¿Parece un PNG entero (firma al inicio e IEND al final)? Detecta archivos truncados o vacíos.
fn looks_like_png(bytes: &[u8]) -> bool {
    bytes.len() >= PNG_SIGNATURE.len() + PNG_IEND.len() && bytes.starts_with(&PNG_SIGNATURE) && bytes.ends_with(&PNG_IEND)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    /// Miniaturas dibujadas por el motor desde que arrancó la app.
    pub renders: u64,
    /// Peticiones atendidas desde la caché de disco.
    pub hits: u64,
    /// Archivos y bytes que hay ahora en la carpeta de la caché.
    pub files: u64,
    pub bytes: u64,
}

pub struct ThumbCache {
    dir: PathBuf,
    limit: u64,
    renders: AtomicU64,
    hits: AtomicU64,
    /// Bytes estimados en disco (se recalcula al recorrer la carpeta). Evita recorrerla en cada escritura.
    approx: Mutex<Option<u64>>,
}

impl ThumbCache {
    pub fn new(dir: PathBuf, limit: u64) -> Self {
        Self { dir, limit, renders: AtomicU64::new(0), hits: AtomicU64::new(0), approx: Mutex::new(None) }
    }

    fn entry(&self, key: &str) -> PathBuf {
        self.dir.join(format!("{key}.png"))
    }

    /// La miniatura guardada, si existe y está entera. Una entrada dañada se borra. Leerla la marca como la más reciente.
    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let path = self.entry(key);
        let bytes = fs::read(&path).ok()?;
        if !looks_like_png(&bytes) {
            let _ = fs::remove_file(&path);
            self.forget_total();
            return None;
        }
        // Marca de uso para la expulsión LRU; si falla no importa, solo se expulsará antes.
        if let Ok(f) = fs::OpenOptions::new().write(true).open(&path) {
            let _ = f.set_modified(SystemTime::now());
        }
        self.hits.fetch_add(1, Ordering::Relaxed);
        Some(bytes)
    }

    /// Guarda la miniatura de forma atómica y expulsa las menos usadas si se pasa del tope. Los fallos se ignoran:
    /// la caché es solo una ayuda y nunca debe impedir mostrar la miniatura.
    pub fn put(&self, key: &str, png: &[u8]) {
        if fs::create_dir_all(&self.dir).is_err() {
            return;
        }
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let tmp = self.dir.join(format!("{key}.{}.{}.tmp", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)));
        if fs::write(&tmp, png).is_err() || fs::rename(&tmp, self.entry(key)).is_err() {
            let _ = fs::remove_file(&tmp);
            return;
        }
        let Ok(mut approx) = self.approx.lock() else { return };
        let total = match *approx {
            Some(t) => t + png.len() as u64,
            None => self.scan().iter().map(|e| e.size).sum(),
        };
        *approx = Some(if total > self.limit { self.evict() } else { total });
    }

    fn forget_total(&self) {
        if let Ok(mut a) = self.approx.lock() {
            *a = None;
        }
    }

    /// Entradas de la carpeta (solo `.png`); los `.tmp` viejos de una escritura interrumpida se borran.
    fn scan(&self) -> Vec<Entry> {
        let Ok(dir) = fs::read_dir(&self.dir) else { return Vec::new() };
        let now = SystemTime::now();
        let mut out = Vec::new();
        for e in dir.flatten() {
            let path = e.path();
            let Ok(meta) = e.metadata() else { continue };
            let used = meta.modified().unwrap_or(UNIX_EPOCH);
            match path.extension().and_then(|x| x.to_str()) {
                Some("png") => out.push(Entry { path, size: meta.len(), used }),
                Some("tmp") if now.duration_since(used).is_ok_and(|age| age.as_secs() > 3600) => {
                    let _ = fs::remove_file(&path);
                }
                _ => {}
            }
        }
        out
    }

    /// Borra las menos usadas hasta caber en el tope; devuelve los bytes que quedan.
    fn evict(&self) -> u64 {
        let mut entries = self.scan();
        let mut total: u64 = entries.iter().map(|e| e.size).sum();
        entries.sort_by_key(|e| e.used);
        for e in entries {
            if total <= self.limit {
                break;
            }
            if fs::remove_file(&e.path).is_ok() {
                total -= e.size;
            }
        }
        total
    }

    pub fn stats(&self) -> CacheStats {
        let entries = self.scan();
        CacheStats {
            renders: self.renders.load(Ordering::Relaxed),
            hits: self.hits.load(Ordering::Relaxed),
            files: entries.len() as u64,
            bytes: entries.iter().map(|e| e.size).sum(),
        }
    }
}

struct Entry {
    path: PathBuf,
    size: u64,
    used: SystemTime,
}

/// Clave de la caché: ruta, tamaño, fecha de modificación y ancho (nunca la contraseña).
pub fn cache_key(path: &Path, size: u64, mtime_ns: u128, width: u32) -> String {
    let mut h = Sha256::new();
    h.update(KEY_VERSION.as_bytes());
    for part in [path.to_string_lossy().as_ref(), &size.to_string(), &mtime_ns.to_string(), &width.to_string()] {
        h.update([0u8]);
        h.update(part.as_bytes());
    }
    h.finalize().iter().fold(String::with_capacity(64), |mut s, b| {
        s.push_str(&format!("{b:02x}"));
        s
    })
}

fn io_error(e: &std::io::Error) -> EngineError {
    if e.kind() == std::io::ErrorKind::NotFound {
        EngineError::Io(crate::engine::Detail::new("fileGone"))
    } else {
        EngineError::Io(e.to_string().into())
    }
}

fn mtime_ns(meta: &fs::Metadata) -> u128 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos())
}

/// Abre el archivo un instante para saber si otro programa lo tiene bloqueado (reintenta 3 veces, P5). Solo un bloqueo que no cede
/// es un error aquí; cualquier otro fallo de apertura lo diagnostica el lector con su mensaje.
fn probe_lock(real: &Path) -> Result<(), EngineError> {
    match crate::retry::open_read(real, None, None) {
        Err(e) if crate::retry::is_transient_lock_for(&e, real) => Err(EngineError::Io(crate::engine::Detail::new("locked"))),
        _ => Ok(()),
    }
}

/// Miniatura PNG de la primera página con `width` px de ancho (acotado a `MIN_WIDTH..=MAX_WIDTH`).
/// Con contraseña no se lee ni se escribe la caché (ver la nota del módulo).
pub fn thumbnail(reader: &dyn PdfReader, cache: &ThumbCache, path: &Path, width: u32, password: Option<&str>) -> Result<Vec<u8>, EngineError> {
    let width = width.clamp(MIN_WIDTH, MAX_WIDTH);
    let real = long(path);
    let meta = fs::metadata(&real).map_err(|e| io_error(&e))?;
    if !meta.is_file() {
        return Err(EngineError::Io(crate::engine::Detail::new("notAFile")));
    }
    let key = password.is_none().then(|| cache_key(path, meta.len(), mtime_ns(&meta), width));
    if let Some(png) = key.as_deref().and_then(|k| cache.get(k)) {
        return Ok(png);
    }
    probe_lock(&real)?;
    let rendered = reader.render_first_page(&real, password, width)?;
    cache.renders.fetch_add(1, Ordering::Relaxed);
    if let Some(k) = &key {
        cache.put(k, &rendered.png);
    }
    Ok(rendered.png)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentDetails {
    pub pages: Option<u32>,
    /// Tamaño de la primera página en puntos (1/72 de pulgada).
    pub page_width_pt: Option<f32>,
    pub page_height_pt: Option<f32>,
    /// Formato reconocido («A4», «Carta»…), con «horizontal» si va apaisada.
    pub page_format: Option<String>,
    pub pdf_version: Option<String>,
    pub encrypted: bool,
    /// Algoritmo de cifrado según qpdf, si lo da.
    pub encryption: Option<String>,
    /// Cifrado y sin la contraseña correcta: no se pudo leer el contenido.
    pub locked: bool,
    /// Por qué no se pudo leer el contenido (dañado, ilegible); `None` si se leyó o solo falta la contraseña.
    pub problem: Option<String>,
    /// El mismo motivo con código, para traducirlo al idioma actual de la interfaz.
    pub problem_msg: Option<crate::i18n::Msg>,
    pub size: u64,
    /// Fecha de modificación en segundos Unix.
    pub modified: i64,
}

/// Formatos de papel habituales en puntos (ancho × alto en vertical).
const FORMATS: [(&str, f32, f32); 5] =
    [("A3", 841.9, 1190.6), ("A4", 595.3, 841.9), ("A5", 419.5, 595.3), ("Carta", 612.0, 792.0), ("Legal", 612.0, 1008.0)];
const FORMAT_TOLERANCE: f32 = 3.0;

pub fn page_format(width_pt: f32, height_pt: f32) -> Option<String> {
    let landscape = width_pt > height_pt;
    let (w, h) = if landscape { (height_pt, width_pt) } else { (width_pt, height_pt) };
    FORMATS
        .iter()
        .find(|(_, fw, fh)| (w - fw).abs() <= FORMAT_TOLERANCE && (h - fh).abs() <= FORMAT_TOLERANCE)
        .map(|(name, _, _)| if landscape { format!("{name} horizontal") } else { (*name).to_string() })
}

/// Metadatos del panel de detalle (spec §5.15). Con un PDF cifrado y sin la contraseña correcta devuelve lo que se
/// sabe sin abrirlo (peso, fecha, cifrado) y `locked`.
pub fn document_details(reader: &dyn PdfReader, path: &Path, password: Option<&str>) -> Result<DocumentDetails, EngineError> {
    let real = long(path);
    let meta = fs::metadata(&real).map_err(|e| io_error(&e))?;
    if !meta.is_file() {
        return Err(EngineError::Io(crate::engine::Detail::new("notAFile")));
    }
    let modified = mtime_ns(&meta) / 1_000_000_000;
    if let Err(e) = probe_lock(&real) {
        return Ok(DocumentDetails {
            pages: None,
            page_width_pt: None,
            page_height_pt: None,
            page_format: None,
            pdf_version: None,
            encrypted: false,
            encryption: None,
            locked: false,
            problem: Some(e.to_string()),
            problem_msg: Some(e.msg()),
            size: meta.len(),
            modified: i64::try_from(modified).unwrap_or(0),
        });
    }
    let enc: Option<EncryptionInfo> = reader.encryption(&real, password);
    let mut d = DocumentDetails {
        pages: None,
        page_width_pt: None,
        page_height_pt: None,
        page_format: None,
        pdf_version: None,
        encrypted: enc.is_some(),
        encryption: enc.and_then(|e| e.label),
        locked: false,
        problem: None,
        problem_msg: None,
        size: meta.len(),
        modified: i64::try_from(modified).unwrap_or(0),
    };
    match reader.page_info(&real, password) {
        Ok(PageInfo { pages, width_pt, height_pt, version }) => {
            d.pages = Some(pages);
            if pages > 0 && width_pt > 0.0 && height_pt > 0.0 {
                d.page_width_pt = Some(width_pt);
                d.page_height_pt = Some(height_pt);
                d.page_format = page_format(width_pt, height_pt);
            }
            d.pdf_version = version;
        }
        Err(EngineError::NeedsPassword | EngineError::WrongPassword) => {
            d.locked = true;
            d.encrypted = true;
        }
        Err(e) => {
            d.problem = Some(e.to_string());
            d.problem_msg = Some(e.msg());
        }
    }
    Ok(d)
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    /// PNG «falso» pero completo (firma + relleno distinguible + IEND).
    fn fake_png(len: usize, tag: u8) -> Vec<u8> {
        let mut v = PNG_SIGNATURE.to_vec();
        v.extend(std::iter::repeat_n(tag, len));
        v.extend_from_slice(&PNG_IEND);
        v
    }

    /// Lector que cuenta cuántas veces dibujó y devuelve un PNG que depende del ancho.
    struct Counting {
        renders: AtomicUsize,
        fail: Option<EngineError>,
    }
    impl Counting {
        fn new() -> Self {
            Self { renders: AtomicUsize::new(0), fail: None }
        }
        fn count(&self) -> usize {
            self.renders.load(Ordering::SeqCst)
        }
    }
    impl PdfReader for Counting {
        fn inspect(&self, _: &Path, _: Option<&str>) -> Result<crate::engine::Inspected, EngineError> {
            Ok(crate::engine::Inspected { pages: 1 })
        }
        fn render_first_page(&self, _: &Path, _: Option<&str>, width: u32) -> Result<crate::engine::Rendered, EngineError> {
            self.renders.fetch_add(1, Ordering::SeqCst);
            if let Some(e) = &self.fail {
                return Err(e.clone());
            }
            Ok(crate::engine::Rendered { png: fake_png(100, (width % 251) as u8), width, height: width * 2 })
        }
    }

    fn setup(limit: u64) -> (tempfile::TempDir, ThumbCache, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let cache = ThumbCache::new(dir.path().join("thumbs"), limit);
        let pdf = dir.path().join("a.pdf");
        fs::write(&pdf, b"%PDF-1.4 contenido").unwrap();
        (dir, cache, pdf)
    }

    #[cfg(windows)]
    #[test]
    fn a_pdf_held_open_by_another_program_gives_a_locked_error_without_drawing() {
        use std::os::windows::fs::OpenOptionsExt;
        let (_d, cache, pdf) = setup(1 << 20);
        let _held = fs::OpenOptions::new().read(true).share_mode(0).open(&pdf).unwrap();
        let reader = Counting::new();
        let err = thumbnail(&reader, &cache, &pdf, 120, None).unwrap_err();
        assert!(err.is_lock(), "{err:?}");
        assert_eq!(reader.count(), 0, "no se dibuja un archivo bloqueado");
        let d = document_details(&reader, &pdf, None).unwrap();
        assert_eq!(d.problem_msg.map(|m| m.code), Some("engine.detail.locked".to_string()));
        assert!(!d.locked, "«locked» es de contraseña, no de bloqueo");
    }

    fn thumbs_files(cache: &ThumbCache) -> Vec<PathBuf> {
        fs::read_dir(&cache.dir).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default()
    }

    #[test]
    fn the_key_depends_on_path_size_time_and_width_but_is_stable() {
        let p = Path::new("C:/x/a.pdf");
        let k = cache_key(p, 10, 5, 240);
        assert_eq!(k, cache_key(p, 10, 5, 240));
        assert_eq!(k.len(), 64, "sha256 en hexadecimal");
        for other in [cache_key(Path::new("C:/x/b.pdf"), 10, 5, 240), cache_key(p, 11, 5, 240), cache_key(p, 10, 6, 240), cache_key(p, 10, 5, 120)] {
            assert_ne!(k, other);
        }
    }

    #[test]
    fn the_second_request_is_served_from_disk_without_rendering() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        let reader = Counting::new();
        let a = thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        let b = thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        assert_eq!(a, b);
        assert_eq!(reader.count(), 1, "la segunda vez no dibuja");
        let s = cache.stats();
        assert_eq!((s.renders, s.hits, s.files), (1, 1, 1));
        assert!(s.bytes > 0);
        // Otro ancho es otra entrada.
        thumbnail(&reader, &cache, &pdf, 120, None).unwrap();
        assert_eq!(reader.count(), 2);
    }

    #[test]
    fn changing_the_file_invalidates_its_thumbnail() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        let reader = Counting::new();
        thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        fs::write(&pdf, b"%PDF-1.4 contenido distinto y mas largo").unwrap();
        thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        assert_eq!(reader.count(), 2, "tamaño distinto: se dibuja de nuevo");
        // Mismo tamaño pero otra fecha de modificación.
        let f = fs::OpenOptions::new().write(true).open(&pdf).unwrap();
        f.set_modified(SystemTime::now() + Duration::from_secs(120)).unwrap();
        drop(f);
        thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        assert_eq!(reader.count(), 3, "otra fecha: se dibuja de nuevo");
    }

    #[test]
    fn a_corrupt_cache_entry_is_dropped_and_redrawn() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        let reader = Counting::new();
        thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        let entry = thumbs_files(&cache).pop().unwrap();
        for bad in [Vec::new(), b"basura".to_vec(), fake_png(50, 1)[..30].to_vec()] {
            fs::write(&entry, &bad).unwrap();
            let png = thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
            assert!(looks_like_png(&png));
            assert!(looks_like_png(&fs::read(&entry).unwrap()), "la entrada se reescribe sana");
        }
        assert_eq!(reader.count(), 4, "cada entrada dañada obligó a dibujar");
    }

    #[test]
    fn a_missing_or_unwritable_cache_folder_never_fails_the_request() {
        let (d, _c, pdf) = setup(DEFAULT_LIMIT);
        // La «carpeta» de la caché es un archivo: no se puede crear ni escribir.
        let blocker = d.path().join("bloqueo");
        fs::write(&blocker, b"x").unwrap();
        let cache = ThumbCache::new(blocker, DEFAULT_LIMIT);
        let reader = Counting::new();
        assert!(thumbnail(&reader, &cache, &pdf, 240, None).is_ok());
        assert!(thumbnail(&reader, &cache, &pdf, 240, None).is_ok());
        assert_eq!(reader.count(), 2, "sin caché se dibuja cada vez, pero responde");
    }

    #[test]
    fn eviction_removes_the_least_recently_used_entries_first() {
        // Cada entrada pesa 8 + 100 + 12 = 120 bytes; el tope deja caber tres.
        let (_d, cache, _pdf) = setup(400);
        let png = fake_png(100, 7);
        cache.put("a", &png);
        std::thread::sleep(Duration::from_millis(30));
        cache.put("b", &png);
        std::thread::sleep(Duration::from_millis(30));
        cache.put("c", &png);
        std::thread::sleep(Duration::from_millis(30));
        assert!(cache.get("a").is_some(), "leer «a» la hace la más reciente");
        std::thread::sleep(Duration::from_millis(30));
        cache.put("d", &png);
        assert!(cache.get("b").is_none(), "«b» era la menos reciente: se expulsa");
        assert!(cache.get("a").is_some() && cache.get("c").is_some() && cache.get("d").is_some());
        assert!(cache.stats().bytes <= 400);
    }

    #[test]
    fn a_single_entry_larger_than_the_limit_is_not_kept_but_still_served() {
        let (_d, cache, pdf) = setup(50);
        let reader = Counting::new();
        let png = thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        assert!(looks_like_png(&png));
        assert_eq!(cache.stats().bytes, 0);
    }

    #[test]
    fn writes_leave_no_temporary_files_behind() {
        let (_d, cache, _pdf) = setup(DEFAULT_LIMIT);
        for i in 0..5 {
            cache.put(&format!("k{i}"), &fake_png(10, i));
        }
        let names: Vec<String> = thumbs_files(&cache).iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 5);
        assert!(names.iter().all(|n| n.ends_with(".png")), "{names:?}");
    }

    #[test]
    fn a_password_means_nothing_is_written_to_disk() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        let reader = Counting::new();
        thumbnail(&reader, &cache, &pdf, 240, Some("secreto")).unwrap();
        thumbnail(&reader, &cache, &pdf, 240, Some("secreto")).unwrap();
        assert_eq!(reader.count(), 2, "con contraseña siempre se dibuja");
        assert!(thumbs_files(&cache).is_empty(), "no se escribe nada en la caché");
        // Y una entrada previa sin contraseña no se sirve a quien trae contraseña (documento distinto en la práctica).
        thumbnail(&reader, &cache, &pdf, 240, None).unwrap();
        assert_eq!(thumbs_files(&cache).len(), 1);
    }

    #[test]
    fn errors_are_returned_and_never_cached() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        let reader = Counting { renders: AtomicUsize::new(0), fail: Some(EngineError::Corrupt("roto".into())) };
        let e = thumbnail(&reader, &cache, &pdf, 240, None).unwrap_err();
        assert!(matches!(e, EngineError::Corrupt(_)));
        assert!(thumbs_files(&cache).is_empty());
        let missing = thumbnail(&Counting::new(), &cache, &pdf.with_file_name("no-existe.pdf"), 240, None).unwrap_err();
        assert!(matches!(missing, EngineError::Io(_)), "{missing:?}");
    }

    #[test]
    fn the_width_is_clamped_to_a_sane_range() {
        let (_d, cache, pdf) = setup(DEFAULT_LIMIT);
        struct Widths(Mutex<Vec<u32>>);
        impl PdfReader for Widths {
            fn inspect(&self, _: &Path, _: Option<&str>) -> Result<crate::engine::Inspected, EngineError> {
                Ok(crate::engine::Inspected { pages: 1 })
            }
            fn render_first_page(&self, _: &Path, _: Option<&str>, width: u32) -> Result<crate::engine::Rendered, EngineError> {
                self.0.lock().unwrap().push(width);
                Ok(crate::engine::Rendered { png: fake_png(1, 0), width, height: width })
            }
        }
        let reader = Widths(Mutex::new(Vec::new()));
        for w in [0, 50, 240, 5000] {
            thumbnail(&reader, &cache, &pdf, w, None).unwrap();
        }
        // 0 y 50 dan el mismo ancho: la segunda sale de la caché.
        assert_eq!(*reader.0.lock().unwrap(), vec![MIN_WIDTH, 240, MAX_WIDTH]);
    }

    #[test]
    fn page_formats_are_recognised_in_both_orientations() {
        assert_eq!(page_format(595.0, 842.0).as_deref(), Some("A4"));
        assert_eq!(page_format(595.276, 841.89).as_deref(), Some("A4"));
        assert_eq!(page_format(842.0, 595.0).as_deref(), Some("A4 horizontal"));
        assert_eq!(page_format(612.0, 792.0).as_deref(), Some("Carta"));
        assert_eq!(page_format(612.0, 1008.0).as_deref(), Some("Legal"));
        assert_eq!(page_format(841.89, 1190.55).as_deref(), Some("A3"));
        assert_eq!(page_format(419.5, 595.3).as_deref(), Some("A5"));
        assert_eq!(page_format(200.0, 200.0), None);
    }
}
