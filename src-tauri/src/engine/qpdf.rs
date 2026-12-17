use super::{classify, Bookmark, Detail, DocFeatures, EncryptionInfo, EngineError, Inspected, MergeInput, PageInfo, PdfMerger, PdfReader, Rendered, Secret};
use serde_json::{json, Value};
use zeroize::Zeroize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
/// Desde este largo Windows puede rechazar la ruta (MAX_PATH = 260, con margen para sufijos).
const LONG_PATH_FROM: usize = 240;


pub fn build_args(inputs: &[MergeInput], output: &Path) -> Vec<String> {
    let mut a: Vec<String> = vec!["--empty".into(), "--pages".into()];
    for i in inputs {
        a.push(i.path.to_string_lossy().into_owned());
        if let Some(pw) = &i.password {
            a.push(format!("--password={}", pw.expose()));
        }
        a.push(i.ranges_spec());
    }
    a.push("--".into());
    a.push(output.to_string_lossy().into_owned());
    a
}

/// Elimina de un texto de diagnóstico cualquier rastro de las contraseñas:
/// tanto el argumento completo como la contraseña suelta (spec §6.5).
pub fn redact(text: &str, inputs: &[MergeInput]) -> String {
    let passwords: Vec<&str> = inputs.iter().filter_map(|i| i.password.as_ref().map(Secret::expose)).collect();
    redact_secrets(text, &passwords)
}

/// Como `redact` con una lista de claves cualquiera (las de origen y las del cifrado de salida, spec D §3.2). Las vacías se ignoran.
pub fn redact_secrets(text: &str, secrets: &[&str]) -> String {
    let mut out = text.to_string();
    // Primero las más largas, para que una contraseña que contenga a otra no quede a medias.
    let mut passwords: Vec<&str> = secrets.iter().copied().filter(|p| !p.is_empty()).collect();
    passwords.sort_by_key(|p| std::cmp::Reverse(p.len()));
    for pw in passwords {
        out = out.replace(pw, "***");
    }
    out
}

/// Archivo de argumentos de qpdf (`@archivo`): un argumento por línea.
///
/// Evita dos problemas de pasar todo por la línea de comandos: el límite de ~32 767 caracteres de
/// Windows (lotes con muchos documentos) y que las contraseñas queden visibles para otros procesos
/// del mismo usuario. Vive en la carpeta temporal del usuario con un nombre único y se borra al soltarlo.
pub struct ArgsFile {
    path: PathBuf,
}

impl ArgsFile {
    pub fn create(args: &[String]) -> Result<Self, EngineError> {
        // Un salto de línea partiría el argumento en dos: se rechaza sin citar el contenido.
        if args.iter().any(|a| a.contains(['\n', '\r'])) {
            return Err(EngineError::Io(Detail::new("newlineArg")));
        }
        let mut text = String::new();
        for a in args {
            text.push_str(a);
            text.push('\n');
        }
        let result = Self::create_bytes(text.as_bytes());
        // El texto lleva las contraseñas: se borra de memoria en cuanto está escrito (o ha fallado).
        text.zeroize();
        result
    }

    /// Archivo privado con exactamente `bytes` (el trabajo JSON de qpdf del cifrado de salida lleva las claves). Mismo nombre único,
    /// mismo borrado en `Drop` y mismo barrido de huérfanos que los archivos de argumentos. El llamante borra `bytes` de memoria.
    pub fn create_bytes(bytes: &[u8]) -> Result<Self, EngineError> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!(
            "vali-qpdf-{}-{nanos}-{}.args",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        // `create_new` falla si ya existe: nunca se reutiliza ni se sigue un archivo ajeno.
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| classify::io_error("argsCreate", &e))?;
        // Desde aquí el archivo existe: si la escritura falla, `Drop` lo borra.
        let file = Self { path };
        let written = f.write_all(bytes);
        written.map_err(|e| classify::io_error("argsWrite", &e))?;
        Ok(file)
    }

    /// Borra los `vali-qpdf-*.args` que quedaron de una ejecución que murió sin correr `Drop` (corte de
    /// luz, proceso terminado): contienen contraseñas en claro. Solo los más antiguos que `min_age`, para
    /// no tocar los de otra instancia que esté uniendo ahora. Devuelve cuántos borró.
    pub fn remove_orphans(dir: &Path, min_age: Duration) -> usize {
        let Ok(entries) = fs::read_dir(dir) else { return 0 };
        let now = SystemTime::now();
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name();
                let name = name.to_string_lossy();
                name.starts_with("vali-qpdf-") && name.ends_with(".args")
            })
            .filter(|e| {
                e.metadata()
                    .and_then(|m| m.modified())
                    .is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age >= min_age))
            })
            .filter(|e| fs::remove_file(e.path()).is_ok())
            .count()
    }

    pub fn for_merge(inputs: &[MergeInput], output: &Path) -> Result<Self, EngineError> {
        let mut args = build_args(inputs, output);
        let file = Self::create(&args);
        args.iter_mut().for_each(Zeroize::zeroize);
        file
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Lo único que ve el sistema operativo: `@ruta-del-archivo`.
    pub fn command_line(&self) -> Vec<String> {
        vec![format!("@{}", self.path.to_string_lossy())]
    }
}

impl Drop for ArgsFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

/// Plazo por lote: un PDF que cuelgue a qpdf no debe dejar la unión «en curso» para siempre (spec §14).
/// Holgado a propósito: unir cientos de MB de escaneos puede tardar minutos.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// Lector que añade a otro la detección de restricciones de permisos con `qpdf --show-encryption`.
pub struct WithRestrictions<R> {
    inner: R,
    exe: PathBuf,
}

impl<R> WithRestrictions<R> {
    pub fn new(inner: R, exe: PathBuf) -> Self {
        Self { inner, exe }
    }
}

impl<R: PdfReader> PdfReader for WithRestrictions<R> {
    fn inspect(&self, path: &Path, password: Option<&str>) -> Result<Inspected, EngineError> {
        self.inner.inspect(path, password)
    }

    /// Firma y XFA los da el lector interior (PDFium); las capas y las firmas anidadas que PDFium no ve, `features::complete` (filtro en
    /// Rust y qpdf solo si hace falta).
    fn inspect_full(&self, path: &Path, password: Option<&str>) -> Result<(Inspected, DocFeatures), EngineError> {
        let (inspected, found) = self.inner.inspect_full(path, password)?;
        if inspected.pages == 0 {
            return Ok((inspected, found));
        }
        Ok((inspected, super::features::complete(&self.exe, path, password, found)))
    }

    fn render_first_page(&self, path: &Path, password: Option<&str>, width: u32) -> Result<Rendered, EngineError> {
        self.inner.render_first_page(path, password, width)
    }

    fn page_info(&self, path: &Path, password: Option<&str>) -> Result<PageInfo, EngineError> {
        self.inner.page_info(path, password)
    }

    fn page_sizes(&self, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
        self.inner.page_sizes(path, password)
    }

    fn page_blankness(&self, path: &Path, password: Option<&str>, first: u32, count: u32) -> Result<Vec<super::PageBlankness>, EngineError> {
        self.inner.page_blankness(path, password, first, count)
    }

    fn render_page(&self, path: &Path, password: Option<&str>, page: u32, width: u32) -> Result<Rendered, EngineError> {
        self.inner.render_page(path, password, page, width)
    }

    fn render_pages_check(&self, path: &Path, password: Option<&str>, pages: &[u32], width: u32) -> Result<(), (u32, EngineError)> {
        self.inner.render_pages_check(path, password, pages, width)
    }

    fn page_text(&self, path: &Path, password: Option<&str>, page: u32, max_chars: usize) -> Result<String, EngineError> {
        self.inner.page_text(path, password, page, max_chars)
    }

    fn encryption(&self, path: &Path, password: Option<&str>) -> Option<EncryptionInfo> {
        if !declares_encryption(path) {
            return None;
        }
        // La contraseña va en un archivo de argumentos (no en la línea de comandos) y se borra al terminar.
        let mut args = vec!["--show-encryption".to_string()];
        if let Some(p) = password {
            args.push(format!("--password={p}"));
        }
        args.push(path.to_string_lossy().into_owned());
        let file = ArgsFile::create(&args);
        args.iter_mut().for_each(Zeroize::zeroize);
        let file = file.ok()?;
        let mut cmd = Command::new(&self.exe);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let out = cmd.args(file.command_line()).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        // Con la contraseña mal puesta qpdf sale con 2 pero igualmente describe el cifrado.
        if !matches!(out.status.code(), Some(0 | 2 | 3)) || text.contains("not encrypted") {
            return None;
        }
        Some(EncryptionInfo { label: Some(encryption_label(&text)).filter(|l| !l.is_empty()) })
    }

    fn is_restricted(&self, path: &Path) -> bool {
        // Solo se lanza qpdf si el archivo declara un diccionario de cifrado.
        if !declares_encryption(path) {
            return false;
        }
        let mut cmd = Command::new(&self.exe);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let Ok(out) = cmd.arg("--show-encryption").arg(path).output() else {
            return false;
        };
        let text = String::from_utf8_lossy(&out.stdout);
        matches!(out.status.code(), Some(0 | 3)) && !text.contains("not encrypted") && text.contains("not allowed")
    }
}

/// Algoritmo de cifrado a partir de la salida de `qpdf --show-encryption`.
fn encryption_label(text: &str) -> String {
    let field = |name: &str| text.lines().find_map(|l| l.trim().strip_prefix(name)).map(|v| v.trim().to_string());
    let method = field("stream encryption method:");
    let revision = field("R =").and_then(|r| r.parse::<u32>().ok());
    match (method.as_deref(), revision) {
        (Some("AESv3"), _) | (_, Some(5 | 6)) => "AES-256".into(),
        (Some("AESv2"), _) => "AES-128".into(),
        (_, Some(2)) => "RC4 de 40 bits".into(),
        (Some("RC4"), _) | (_, Some(3)) => "RC4 de 128 bits".into(),
        _ => String::new(),
    }
}

/// ¿Aparece `/Encrypt` en el primer o el último MiB del archivo? El tráiler está al final, salvo en los
/// PDFs linealizados, donde el de la primera página está al principio. Filtro barato antes de lanzar qpdf.
fn declares_encryption(path: &Path) -> bool {
    use std::io::{Seek, SeekFrom};
    const WINDOW: u64 = 1 << 20;
    const NEEDLE: &[u8] = b"/Encrypt";
    let Ok(mut f) = fs::File::open(path) else { return false };
    let len = f.metadata().map_or(0, |m| m.len());
    let mut window = |start: u64| -> bool {
        let mut buf = Vec::new();
        f.seek(SeekFrom::Start(start)).is_ok() && (&mut f).take(WINDOW).read_to_end(&mut buf).is_ok() && buf.windows(NEEDLE.len()).any(|w| w == NEEDLE)
    };
    window(0) || (len > WINDOW && window(len.saturating_sub(WINDOW)))
}

pub struct QpdfMerger {
    exe: PathBuf,
    timeout: Duration,
    /// PDFium: el segundo motor con el que se verifica el PDF unido (spec H). Sin él, esas comprobaciones quedan «parciales».
    reader: Option<std::sync::Arc<dyn PdfReader>>,
}

#[path = "qpdf_post.rs"]
mod post;
pub use post::{encryption_mismatch, flatten_targets};

#[path = "qpdf_normalize.rs"]
mod normalize_io;

/// Lee un tubo del proceso en un hilo aparte, para que qpdf nunca se bloquee escribiendo mucho texto.
fn drain<R: Read + Send + 'static>(pipe: Option<R>) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = pipe {
            let _ = r.read_to_end(&mut buf);
        }
        buf
    })
}

impl QpdfMerger {
    pub fn new(exe: PathBuf) -> Self {
        Self { exe, timeout: DEFAULT_TIMEOUT, reader: None }
    }

    /// Usa `reader` (PDFium) como segundo motor de la verificación del PDF unido (spec H).
    #[must_use]
    pub fn with_reader(mut self, reader: std::sync::Arc<dyn PdfReader>) -> Self {
        self.reader = Some(reader);
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    fn command(&self) -> Command {
        let mut cmd = Command::new(&self.exe);
        // qpdf es un exe de consola: sin esta marca, cada ejecución abriría una ventana en builds
        // con windows_subsystem = "windows". 0x0800_0000 = CREATE_NO_WINDOW.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd
    }

    /// Páginas que tiene de verdad el archivo escrito (la salida no va cifrada, no hace falta clave).
    fn count_pages(&self, output: &Path) -> Result<u32, EngineError> {
        let out = self
            .command()
            .arg("--show-npages")
            .arg(output)
            .output()
            .map_err(|e| classify::io_error("checkResult", &e))?;
        let text = String::from_utf8_lossy(&out.stdout);
        match (out.status.code(), text.trim().parse::<u32>()) {
            (Some(0 | 3), Ok(n)) => Ok(n),
            _ => Err(EngineError::Corrupt(Detail::new("resultUnreadable"))),
        }
    }
}

impl PdfMerger for QpdfMerger {
    fn add_bookmarks(&self, pdf: &Path, marks: &[Bookmark]) -> Result<(), EngineError> {
        if marks.is_empty() {
            return Ok(());
        }
        self.with_short_copy(pdf, |p| self.write_bookmarks(p, marks))
    }

    fn add_index(&self, pdf: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
        self.with_short_copy(pdf, |p| self.prepend_index(p, sheet))
    }

    fn normalize_pages(&self, pdf: &Path, spec: &super::NormalizeSpec, cancel: &AtomicBool) -> Result<u32, EngineError> {
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        self.with_short_copy(pdf, |p| self.normalize_in_place(p, spec, cancel))
    }

    fn set_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
        if entries.is_empty() {
            return Ok(());
        }
        self.with_short_copy(pdf, |p| self.write_metadata(p, entries))
    }

    fn source_outline(&self, input: &MergeInput) -> Result<Vec<Bookmark>, EngineError> {
        if !(cfg!(windows) && input.path.as_os_str().len() >= LONG_PATH_FROM) {
            return self.read_outline(input, &input.path);
        }
        // Ruta de más de 260 caracteres: se lee un enlace o copia con nombre corto en la carpeta temporal.
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-outline-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| classify::io_error("tempDir", &e))?;
        let short = dir.join("origen.pdf");
        let long = crate::originals::long(&input.path);
        let result = fs::hard_link(&long, &short)
            .or_else(|_| fs::copy(&long, &short).map(|_| ()))
            .map_err(|e| classify::io_error("longPathOriginal", &e))
            .and_then(|()| self.read_outline(input, &short));
        let _ = fs::remove_dir_all(&dir);
        result
    }

    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        self.merge_cancellable(inputs, output, &AtomicBool::new(false))
    }

    fn encrypt(&self, pdf: &Path, spec: &super::EncryptSpec, cancel: &AtomicBool) -> Result<(), EngineError> {
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        self.with_short_copy(pdf, |p| self.encrypt_in_place(p, spec, cancel))
    }

    fn verify_encrypted(&self, pdf: &Path, spec: &super::EncryptSpec, pages: u32) -> Result<(), EngineError> {
        self.with_short_view(pdf, |p| self.verify_encrypted_file(p, spec, pages))
    }

    fn check_structure(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<String>, EngineError> {
        self.check_file(pdf, password)
    }

    fn outline_targets(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<u32>, EngineError> {
        self.outline_page_targets(pdf, password)
    }

    fn verify_reader(&self) -> Option<&dyn PdfReader> {
        self.reader.as_deref()
    }

    fn merge_cancellable(&self, inputs: &[MergeInput], output: &Path, cancel: &AtomicBool) -> Result<u32, EngineError> {
        let needs_staging = cfg!(windows)
            && (output.as_os_str().len() >= LONG_PATH_FROM || inputs.iter().any(|i| i.path.as_os_str().len() >= LONG_PATH_FROM));
        if !needs_staging {
            return self.run(inputs, output, cancel);
        }
        self.run_staged(inputs, output, cancel)
    }
}

/// JSON de `qpdf --json=2` con las claves pedidas (la salida 3 = solo avisos también vale).
fn parse_json_output(out: &std::process::Output, what: &str) -> Result<Value, EngineError> {
    match out.status.code() {
        Some(0 | 3) => serde_json::from_slice(&out.stdout).map_err(|e| EngineError::Corrupt(Detail::new(&format!("jsonBad_{what}")).with("detail", &e))),
        _ => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            Err(classify::qpdf_error(&stderr).unwrap_or_else(|| EngineError::Corrupt(Detail::new(&format!("jsonFail_{what}")).with("detail", stderr.trim()))))
        }
    }
}

impl QpdfMerger {
    fn qpdf_json(&self, pdf: &Path, args: &[&str], what: &str) -> Result<Value, EngineError> {
        let out = self
            .command()
            .arg("--json=2")
            .args(args)
            .arg(pdf)
            .output()
            .map_err(|e| classify::io_error("qpdfLaunch", &e))?;
        parse_json_output(&out, what)
    }

    /// Ejecuta `f` sobre `pdf`; si su ruta pasa de 260 caracteres (qpdf no la abre) trabaja sobre una copia con
    /// nombre corto en la carpeta temporal y devuelve el resultado al original.
    fn with_short_copy<T>(&self, pdf: &Path, f: impl FnOnce(&Path) -> Result<T, EngineError>) -> Result<T, EngineError> {
        if !(cfg!(windows) && pdf.as_os_str().len() >= LONG_PATH_FROM) {
            return f(pdf);
        }
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-marks-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| classify::io_error("tempDir", &e))?;
        let short = dir.join("lote.pdf");
        let result = fs::copy(crate::originals::long(pdf), &short)
            .map_err(|e| classify::io_error("prepareLot", &e))
            .and_then(|_| f(&short))
            .and_then(|value| {
                fs::copy(&short, crate::originals::long(pdf)).map(|_| value).map_err(|e| classify::io_error("saveChanges", &e))
            });
        let _ = fs::remove_dir_all(&dir);
        result
    }

    /// Aplica `update` (JSON de `--update-from-json`) a `pdf`, comprueba el resultado con `verify` y solo entonces lo
    /// deja en lugar del original. Si algo falla, `pdf` queda como estaba y no quedan archivos temporales.
    fn rewrite(&self, pdf: &Path, update: &Value, tag: &str, verify: &dyn Fn(&Path) -> Result<(), EngineError>) -> Result<(), EngineError> {
        let stem = pdf.as_os_str().to_string_lossy().into_owned();
        let (json_path, marked) = (PathBuf::from(format!("{stem}.{tag}.json")), PathBuf::from(format!("{stem}.{tag}")));
        let run = || -> Result<(), EngineError> {
            let bytes = serde_json::to_vec(update).map_err(|e| EngineError::Io(e.to_string().into()))?;
            fs::write(&json_path, bytes).map_err(|e| classify::io_error("prepareChanges", &e))?;
            let out = self
                .command()
                .arg(pdf)
                .arg(format!("--update-from-json={}", json_path.display()))
                .arg(&marked)
                .output()
                .map_err(|e| classify::io_error("qpdfLaunch", &e))?;
            if !matches!(out.status.code(), Some(0 | 3)) {
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(classify::qpdf_error(&stderr).unwrap_or_else(|| EngineError::Corrupt(Detail::new("qpdfWriteChanges").with("detail", stderr.trim()))));
            }
            verify(&marked)?;
            fs::rename(&marked, pdf).map_err(|e| classify::io_error("saveChanges", &e))
        };
        let result = run();
        let _ = fs::remove_file(&json_path);
        let _ = fs::remove_file(&marked);
        result
    }

    /// Escribe los marcadores en `pdf` con qpdf y los relee para comprobar que quedaron: el mismo árbol (títulos,
    /// páginas y anidado) que se pidió. Si algo falla, `pdf` queda como estaba.
    fn write_bookmarks(&self, pdf: &Path, marks: &[Bookmark]) -> Result<(), EngineError> {
        let info = self.qpdf_json(pdf, &["--json-key=pages", "--json-key=qpdf", "--json-object=trailer"], "pages")?;
        let pages: Vec<String> = info["pages"]
            .as_array()
            .ok_or_else(|| EngineError::Corrupt(Detail::new("qpdfNoPages")))?
            .iter()
            .filter_map(|p| p["object"].as_str().map(str::to_owned))
            .collect();
        let max_id = info["qpdf"][0]["maxobjectid"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or_else(|| EngineError::Corrupt(Detail::new("qpdfNoMaxObj")))?;
        let root = info["qpdf"][1]["trailer"]["value"]["/Root"]
            .as_str()
            .ok_or_else(|| EngineError::Corrupt(Detail::new("noCatalog")))?
            .to_owned();
        let root_number = root.split(' ').next().unwrap_or("1");
        let cat = self.qpdf_json(pdf, &["--json-key=qpdf", &format!("--json-object={root_number}")], "catalog")?;
        let catalog = cat["qpdf"][1][format!("obj:{root}")]["value"].clone();
        if !catalog.is_object() {
            return Err(EngineError::Corrupt(Detail::new("catalogUnreadable")));
        }
        let update = outline_update(&root, &catalog, max_id, &pages, marks)?;
        let expected = expected_tree(marks);
        self.rewrite(pdf, &update, "marcadores", &|marked| {
            // Releer el resultado: el mismo árbol de marcadores, con sus títulos y sus páginas.
            let check = self.qpdf_json(marked, &["--json-key=outlines"], "bookmarks")?;
            if found_tree(&check["outlines"], 0) != expected {
                return Err(EngineError::Corrupt(Detail::new("bookmarksMismatch")));
            }
            Ok(())
        })
    }

    /// Genera el índice, lo antepone a `pdf` con `--pages` y comprueba que el resultado tiene las páginas esperadas
    /// (las del índice más las que había). Si algo falla, `pdf` queda como estaba y no quedan archivos temporales.
    fn prepend_index(&self, pdf: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
        let stem = pdf.as_os_str().to_string_lossy().into_owned();
        let (index, joined) = (PathBuf::from(format!("{stem}.indice.pdf")), PathBuf::from(format!("{stem}.indice")));
        let run = || -> Result<u32, EngineError> {
            let before = self.count_pages(pdf)?;
            fs::write(&index, crate::indexsheet::build_pdf(sheet)).map_err(|e| classify::io_error("prepareIndex", &e))?;
            let added = self.count_pages(&index)?;
            let out = self
                .command()
                .arg("--empty")
                .arg("--pages")
                .arg(&index)
                .arg("1-z")
                .arg(pdf)
                .arg("1-z")
                .arg("--")
                .arg(&joined)
                .output()
                .map_err(|e| classify::io_error("qpdfLaunch", &e))?;
            if !matches!(out.status.code(), Some(0 | 3)) {
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(classify::qpdf_error(&stderr).unwrap_or_else(|| EngineError::Corrupt(Detail::new("prependIndex").with("detail", stderr.trim()))));
            }
            if self.count_pages(&joined)? != before + added {
                return Err(EngineError::Corrupt(Detail::new("indexPageCount")));
            }
            fs::rename(&joined, pdf).map_err(|e| EngineError::Io(Detail::new("saveIndex").with("detail", &e)))?;
            Ok(added)
        };
        let result = run();
        let _ = fs::remove_file(&index);
        let _ = fs::remove_file(&joined);
        result
    }

    /// Añade `entries` (clave sin «/», valor) al diccionario Info de `pdf` conservando lo que ya tuviera, y lo relee.
    fn write_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
        if let Some((k, _)) = entries.iter().find(|(k, _)| k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric())) {
            return Err(EngineError::Corrupt(Detail::new("badMetaName").with("key", k)));
        }
        let pages_before = self.count_pages(pdf)?;
        let tr = self.qpdf_json(pdf, &["--json-key=qpdf", "--json-object=trailer"], "trailer")?;
        let max_id = tr["qpdf"][0]["maxobjectid"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or_else(|| EngineError::Corrupt(Detail::new("qpdfNoMaxObj")))?;
        let mut trailer = tr["qpdf"][1]["trailer"]["value"].clone();
        if !trailer.is_object() {
            return Err(EngineError::Corrupt(Detail::new("trailerUnreadable")));
        }
        // Dónde vive el diccionario Info: un objeto indirecto existente, uno directo en el tráiler o ninguno (se crea).
        let (key, mut dict, in_trailer) = match trailer["/Info"].clone() {
            Value::String(r) if r.ends_with(" R") => {
                let n = r.split(' ').next().unwrap_or("0");
                let obj = self.qpdf_json(pdf, &["--json-key=qpdf", &format!("--json-object={n}")], "info")?;
                let dict = obj["qpdf"][1][format!("obj:{r}")]["value"].clone();
                (format!("obj:{r}"), if dict.is_object() { dict } else { json!({}) }, false)
            }
            Value::Object(d) => (String::new(), Value::Object(d), true),
            _ => {
                let id = max_id + 1;
                trailer["/Info"] = format!("{id} 0 R").into();
                trailer["/Size"] = (id + 1).into();
                (format!("obj:{id} 0 R"), json!({}), false)
            }
        };
        for (k, v) in entries {
            dict[format!("/{k}")] = format!("u:{v}").into();
        }
        let mut objects = serde_json::Map::new();
        if in_trailer {
            trailer["/Info"] = dict.clone();
        } else {
            objects.insert(key, json!({ "value": dict }));
        }
        // El tráiler solo se reescribe cuando cambia (Info nuevo o directo).
        if in_trailer || tr["qpdf"][1]["trailer"]["value"]["/Info"] != trailer["/Info"] {
            objects.insert("trailer".into(), json!({ "value": trailer }));
        }
        let update = json!({ "version": 2, "qpdf": [{ "jsonversion": 2 }, Value::Object(objects)] });
        self.rewrite(pdf, &update, "metadatos", &|marked| {
            if self.count_pages(marked)? != pages_before {
                return Err(EngineError::Corrupt(Detail::new("metaPageCount")));
            }
            let tr = self.qpdf_json(marked, &["--json-key=qpdf", "--json-object=trailer"], "trailer")?;
            let info = match &tr["qpdf"][1]["trailer"]["value"]["/Info"] {
                Value::String(r) => {
                    let n = r.split(' ').next().unwrap_or("0");
                    let obj = self.qpdf_json(marked, &["--json-key=qpdf", &format!("--json-object={n}")], "info")?;
                    obj["qpdf"][1][format!("obj:{r}")]["value"].clone()
                }
                direct => direct.clone(),
            };
            for (k, v) in entries {
                if info[format!("/{k}")].as_str().and_then(pdf_text).as_deref() != Some(v.as_str()) {
                    return Err(EngineError::Corrupt(Detail::new("metaNotWritten").with("key", k)));
                }
            }
            Ok(())
        })
    }

    /// Lee con qpdf los marcadores de un documento de origen (con su contraseña, que viaja por un archivo de argumentos
    /// y nunca por la línea de comandos), con las páginas del propio documento.
    fn read_outline(&self, input: &MergeInput, path: &Path) -> Result<Vec<Bookmark>, EngineError> {
        let mut args = vec!["--json=2".to_owned(), "--json-key=outlines".to_owned()];
        if let Some(pw) = &input.password {
            args.push(format!("--password={}", pw.expose()));
        }
        args.push(path.to_string_lossy().into_owned());
        let file = ArgsFile::create(&args);
        args.iter_mut().for_each(Zeroize::zeroize);
        let file = file?;
        let out = self
            .command()
            .args(file.command_line())
            .output()
            .map_err(|e| launch_error(&e, std::slice::from_ref(input)))?;
        let json = parse_json_output(&out, "bookmarks").map_err(|e| match e {
            EngineError::Corrupt(d) => EngineError::Corrupt(d.redacted(|t| redact(t, std::slice::from_ref(input)))),
            other => other,
        })?;
        Ok(parse_outline(&json["outlines"], 0))
    }

    /// qpdf no abre rutas de más de 260 caracteres (ni con `\?\`): los originales se enlazan o copian a
    /// una carpeta temporal con nombres cortos, se une allí y el resultado se mueve al destino.
    fn run_staged(&self, inputs: &[MergeInput], output: &Path, cancel: &AtomicBool) -> Result<u32, EngineError> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-stage-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| classify::io_error("tempDir", &e))?;
        let result = (|| {
            let mut staged = Vec::with_capacity(inputs.len());
            for (n, i) in inputs.iter().enumerate() {
                let short = dir.join(format!("{n}.pdf"));
                // Mismo volumen: enlace duro (instantáneo); si no se puede, se copia.
                let from = crate::originals::long(&i.path);
                fs::hard_link(&from, &short)
                    .or_else(|_| fs::copy(&from, &short).map(|_| ()))
                    .map_err(|e| classify::io_error("longPathOriginal", &e))?;
                staged.push(MergeInput { path: short, ..i.clone() });
            }
            let staged_out = dir.join("salida.pdf");
            let pages = self.run(&staged, &staged_out, cancel).map_err(|e| restore_staged_name(e, inputs))?;
            let to = crate::originals::long(output);
            fs::rename(&staged_out, &to)
                .or_else(|_| fs::copy(&staged_out, &to).map(|_| ()))
                .map_err(|e| classify::io_error("saveResult", &e))?;
            Ok(pages)
        })();
        let _ = fs::remove_dir_all(&dir);
        result
    }

    fn run(&self, inputs: &[MergeInput], output: &Path, cancel: &AtomicBool) -> Result<u32, EngineError> {
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        // Si falla la preparación, el error no incluye contraseñas (no cita los argumentos).
        let args_file = ArgsFile::for_merge(inputs, output)?;
        let mut cmd = self.command();
        cmd.args(args_file.command_line()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // El error de E/S del sistema no incluye los argumentos, pero se redacta igualmente.
        let mut child = cmd
            .spawn()
            .map_err(|e| launch_error(&e, inputs))?;
        let (stdout, stderr) = (drain(child.stdout.take()), drain(child.stderr.take()));

        let deadline = Instant::now() + self.timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(e) => {
                    let _ = child.kill();
                    return Err(EngineError::Io(Detail::new("qpdfWatch").with("detail", redact(&e.to_string(), inputs))));
                }
            }
            let stop = if cancel.load(Ordering::SeqCst) {
                Some(EngineError::Cancelled)
            } else if Instant::now() >= deadline {
                Some(EngineError::Timeout(Detail::new("qpdfTimeout").with("secs", self.timeout.as_secs())))
            } else {
                None
            };
            if let Some(err) = stop {
                // Los hilos de lectura no se esperan: un proceso hijo de qpdf podría retener los tubos.
                let _ = child.kill();
                let _ = child.wait();
                return Err(err);
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        let (stdout, stderr) = (stdout.join().unwrap_or_default(), stderr.join().unwrap_or_default());
        // qpdf devuelve 0 = correcto, 3 = correcto con advertencias, 2 = error.
        match status.code() {
            // Se devuelven las páginas del archivo escrito, no las declaradas: así merge.rs detecta un
            // original que cambió o un recuento erróneo enviado por la interfaz.
            Some(0) | Some(3) => self.count_pages(output),
            _ => {
                let raw = format!("{} {}", String::from_utf8_lossy(&stderr), String::from_utf8_lossy(&stdout));
                Err(merge_failure_for(&redact(raw.trim(), inputs), inputs))
            }
        }
    }
}

/// Un error de la unión en copias de nombre corto (`0.pdf`, `1.pdf`…) nombra la copia: se devuelve el nombre del original.
fn restore_staged_name(err: EngineError, inputs: &[MergeInput]) -> EngineError {
    let fix = |mut m: crate::i18n::Msg| {
        let original = m
            .params
            .get(classify::FILE)
            .and_then(|f| f.strip_suffix(".pdf")?.parse::<usize>().ok())
            .and_then(|n| inputs.get(n)?.path.file_name().map(|f| f.to_string_lossy().into_owned()));
        if let Some(name) = original {
            m.params.insert(classify::FILE.into(), name);
        }
        Detail::Coded(m)
    };
    match err {
        EngineError::Corrupt(Detail::Coded(m)) => EngineError::Corrupt(fix(m)),
        EngineError::Io(Detail::Coded(m)) => EngineError::Io(fix(m)),
        other => other,
    }
}

/// qpdf no se pudo lanzar: por el código del sistema si se conoce (p. ej. 2 = no está el ejecutable), y si no, el texto sin contraseñas.
fn launch_error(e: &std::io::Error, inputs: &[MergeInput]) -> EngineError {
    match classify::os_msg(e) {
        Some(m) => EngineError::Io(Detail::Coded(m)),
        None => EngineError::Io(Detail::new("qpdfLaunch").with("detail", redact(&e.to_string(), inputs))),
    }
}

/// Clasifica el texto de error de un qpdf que falló al unir: problemas al escribir el resultado (permisos, disco lleno) no son
/// un PDF dañado, y así el aviso lleva a la causa real (spec §13).
/// Como `merge_failure`, y además reconoce un original abierto por otro programa: qpdf (fopen) lo cuenta como «Permission denied»,
/// que no se distingue de un permiso real por el texto. Se distingue sondeando el original que nombra el error: si Windows lo da como
/// violación de uso compartido, es un bloqueo transitorio (reintentable, P5), no un permiso.
fn merge_failure_for(raw: &str, inputs: &[MergeInput]) -> EngineError {
    let denied = raw.to_lowercase().contains("permission denied") || raw.to_lowercase().contains("access is denied");
    let paths: Vec<&Path> = inputs.iter().map(|i| i.path.as_path()).collect();
    if denied && inputs.iter().any(|i| raw.contains(&*i.path.to_string_lossy()) && std::fs::File::open(&i.path).is_err_and(|e| crate::retry::is_transient_lock(&e))) {
        return classify::name_the_input(EngineError::Io(Detail::new("locked")), raw, &paths);
    }
    classify::name_the_input(merge_failure(raw), raw, &paths)
}

fn merge_failure(raw: &str) -> EngineError {
    if super::lock_text(raw) {
        return EngineError::Io(Detail::new("locked"));
    }
    let lower = raw.to_lowercase();
    let write_problem = ["permission denied", "access is denied", "no space left", "disk full", "read-only file system"];
    if write_problem.iter().any(|p| lower.contains(p)) {
        // La causa probable va traducida; el texto de qpdf queda como detalle técnico (`raw`).
        return EngineError::Io(Detail::new("destWrite").with(classify::RAW, raw));
    }
    classify::qpdf_error(raw).unwrap_or_else(|| EngineError::Corrupt(raw.into()))
}

/// Texto de una cadena PDF tal como la lista `qpdf --json=2`: `u:` lleva el texto tal cual; `b:` los bytes en hexadecimal,
/// que qpdf usa cuando el texto cabe en PDFDocEncoding (p. ej. «ñ» o ««») o va en UTF-16 con BOM.
pub fn pdf_text(raw: &str) -> Option<String> {
    if let Some(t) = raw.strip_prefix("u:") {
        return Some(t.to_owned());
    }
    let hex = raw.strip_prefix("b:")?;
    if hex.len() % 2 != 0 {
        return None;
    }
    let bytes: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok()).collect::<Option<_>>()?;
    if let Some(utf16) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let units: Vec<u16> = utf16.as_chunks::<2>().0.iter().map(|c| u16::from_be_bytes(*c)).collect();
        return String::from_utf16(&units).ok();
    }
    if let Some(utf8) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8(utf8.to_vec()).ok();
    }
    // PDFDocEncoding: igual a Latin-1 salvo en 0x18-0x1F y 0x80-0xA0.
    const HIGH: [char; 33] = [
        '•', '†', '‡', '…', '—', '–', 'ƒ', '⁄', '‹', '›', '−', '‰', '„', '“', '”', '‘', '’', '‚', '™', 'ﬁ', 'ﬂ', 'Ł', 'Œ', 'Š', 'Ÿ', 'Ž', 'ı', 'ł', 'œ', 'š', 'ž',
        '�', '€',
    ];
    const LOW: [char; 8] = ['˘', 'ˇ', 'ˆ', '˙', '˝', '˛', '˚', '˜'];
    Some(
        bytes
            .iter()
            .map(|&b| match b {
                0x18..=0x1F => LOW[usize::from(b - 0x18)],
                0x80..=0xA0 => HIGH[usize::from(b - 0x80)],
                _ => char::from(b),
            })
            .collect(),
    )
}

/// Un marcador reducido a lo que se compara al releer el resultado: título, página y sus hijos.
#[derive(Debug, PartialEq, Eq)]
struct Node {
    title: String,
    page: u64,
    kids: Vec<Node>,
}

fn expected_tree(marks: &[Bookmark]) -> Vec<Node> {
    marks.iter().map(|m| Node { title: m.title.clone(), page: u64::from(m.page), kids: expected_tree(&m.kids) }).collect()
}

/// Profundidad máxima que se lee de un árbol de marcadores ajeno (un PDF hostil podría anidar sin fin).
const MAX_OUTLINE_DEPTH: usize = 32;

/// El árbol que qpdf lista en `--json-key=outlines`, reducido igual que `expected_tree` (sin destino = página 0).
fn found_tree(items: &Value, depth: usize) -> Vec<Node> {
    let Some(items) = items.as_array().filter(|_| depth <= MAX_OUTLINE_DEPTH) else { return Vec::new() };
    items
        .iter()
        .map(|o| Node {
            title: o["title"].as_str().unwrap_or_default().to_owned(),
            page: o["destpageposfrom1"].as_u64().unwrap_or(0),
            kids: found_tree(&o["kids"], depth + 1),
        })
        .collect()
}

/// Los marcadores de `--json-key=outlines` como árbol de `Bookmark`, con el resto del destino (`/XYZ`…) si lo había.
fn parse_outline(items: &Value, depth: usize) -> Vec<Bookmark> {
    let Some(items) = items.as_array().filter(|_| depth <= MAX_OUTLINE_DEPTH) else { return Vec::new() };
    items
        .iter()
        .map(|o| Bookmark {
            title: o["title"].as_str().unwrap_or_default().to_owned(),
            page: o["destpageposfrom1"].as_u64().and_then(|p| u32::try_from(p).ok()).unwrap_or(0),
            kids: parse_outline(&o["kids"], depth + 1),
            open: o["open"].as_bool().unwrap_or(false),
            view: o["dest"].as_array().map(|d| d.iter().skip(1).cloned().collect()).unwrap_or_default(),
        })
        .collect()
}

/// JSON de `--update-from-json` que añade el árbol de marcadores `marks` (con sus hijos anidados).
///
/// `catalog_ref` es el objeto raíz (`"1 0 R"`) y `catalog` su diccionario actual (qpdf reemplaza el objeto
/// entero, así que se conservan sus claves); `max_id` el mayor número de objeto del archivo (los nuevos van
/// después, en preorden) y `pages` los objetos de página en orden. Los títulos van como cadenas Unicode (`u:`).
/// Un marcador con `page == 0` no lleva destino (solo título), pero los de primer nivel siempre deben llevarlo.
pub fn outline_update(catalog_ref: &str, catalog: &Value, max_id: u32, pages: &[String], marks: &[Bookmark]) -> Result<Value, EngineError> {
    if marks.is_empty() {
        return Err(EngineError::Corrupt(Detail::new("noBookmarks")));
    }
    let page_of = |m: &Bookmark| {
        usize::try_from(m.page)
            .ok()
            .and_then(|p| p.checked_sub(1))
            .and_then(|i| pages.get(i))
            .cloned()
            .ok_or_else(|| EngineError::Corrupt(Detail::new("bookmarkBadPage").with("title", &m.title).with("page", m.page)))
    };
    if let Some(m) = marks.iter().find(|m| m.page == 0) {
        return Err(EngineError::Corrupt(Detail::new("bookmarkNoPage").with("title", &m.title)));
    }
    let root_id = max_id + 1;
    let reference = |id: u32| format!("{id} 0 R");
    let mut catalog = catalog.clone();
    catalog["/Outlines"] = reference(root_id).into();
    let mut objects = serde_json::Map::new();
    objects.insert(format!("obj:{catalog_ref}"), json!({ "value": catalog }));
    let mut next_id = root_id + 1;
    // Escribe los hermanos de `level_marks` bajo `parent`; devuelve (primero, último, cuántos se ven sin abrir nada más).
    fn level(
        level_marks: &[Bookmark],
        parent: u32,
        next_id: &mut u32,
        objects: &mut serde_json::Map<String, Value>,
        page_of: &dyn Fn(&Bookmark) -> Result<String, EngineError>,
    ) -> Result<(u32, u32, i64), EngineError> {
        let mut ids = vec![0u32; level_marks.len()];
        let mut visible = 0i64;
        let mut written: Vec<(u32, Value)> = Vec::new();
        for (i, m) in level_marks.iter().enumerate() {
            let id = *next_id;
            *next_id += 1;
            ids[i] = id;
            let mut item = json!({ "/Title": format!("u:{}", m.title), "/Parent": format!("{parent} 0 R") });
            if m.page > 0 {
                let mut dest = vec![Value::String(page_of(m)?)];
                if m.view.is_empty() {
                    dest.push(Value::String("/Fit".into()));
                } else {
                    dest.extend(m.view.iter().cloned());
                }
                item["/Dest"] = Value::Array(dest);
            }
            visible += 1;
            if !m.kids.is_empty() {
                let (first, last, below) = level(&m.kids, id, next_id, objects, page_of)?;
                item["/First"] = format!("{first} 0 R").into();
                item["/Last"] = format!("{last} 0 R").into();
                // Abierto: cuenta los descendientes visibles; cerrado: su número en negativo (PDF 32000, §12.3.3).
                item["/Count"] = (if m.open { below } else { -below }).into();
                if m.open {
                    visible += below;
                }
            }
            written.push((id, item));
        }
        for (i, (id, mut item)) in written.into_iter().enumerate() {
            if i > 0 {
                item["/Prev"] = format!("{} 0 R", ids[i - 1]).into();
            }
            if i + 1 < ids.len() {
                item["/Next"] = format!("{} 0 R", ids[i + 1]).into();
            }
            objects.insert(format!("obj:{id} 0 R"), json!({ "value": item }));
        }
        let first = ids.first().copied().unwrap_or(0);
        let last = ids.last().copied().unwrap_or(0);
        // Los hijos de este nivel que se ven sin abrir nada más son los propios hermanos y los de los abiertos.
        Ok((first, last, visible))
    }
    let (first, last, visible) = level(marks, root_id, &mut next_id, &mut objects, &page_of)?;
    objects.insert(
        format!("obj:{}", reference(root_id)),
        json!({ "value": { "/Type": "/Outlines", "/First": reference(first), "/Last": reference(last), "/Count": visible } }),
    );
    Ok(json!({ "version": 2, "qpdf": [{ "jsonversion": 2 }, Value::Object(objects)] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marks() -> Vec<Bookmark> {
        vec![Bookmark::at("Factura ñ 1", 1), Bookmark::at("Dos", 3)]
    }

    fn pages() -> Vec<String> {
        vec!["3 0 R".into(), "4 0 R".into(), "5 0 R".into()]
    }

    #[test]
    fn outline_update_links_one_bookmark_per_document_to_its_first_page() {
        let catalog = json!({"/Type": "/Catalog", "/Pages": "2 0 R", "/Names": "9 0 R"});
        let u = outline_update("1 0 R", &catalog, 71, &pages(), &marks()).unwrap();
        let objs = &u["qpdf"][1];
        // El catálogo conserva lo que tenía y apunta al árbol de marcadores (objetos nuevos desde maxobjectid + 1).
        assert_eq!(objs["obj:1 0 R"]["value"]["/Names"], "9 0 R");
        assert_eq!(objs["obj:1 0 R"]["value"]["/Outlines"], "72 0 R");
        assert_eq!(objs["obj:72 0 R"]["value"], json!({"/Type": "/Outlines", "/First": "73 0 R", "/Last": "74 0 R", "/Count": 2}));
        assert_eq!(
            objs["obj:73 0 R"]["value"],
            json!({"/Title": "u:Factura ñ 1", "/Parent": "72 0 R", "/Next": "74 0 R", "/Dest": ["3 0 R", "/Fit"]})
        );
        assert_eq!(objs["obj:74 0 R"]["value"], json!({"/Title": "u:Dos", "/Parent": "72 0 R", "/Prev": "73 0 R", "/Dest": ["5 0 R", "/Fit"]}));
        assert_eq!(u["version"], 2);
    }

    fn nested() -> Vec<Bookmark> {
        let mut d = Bookmark::at("D", 3);
        d.view = vec![json!("/XYZ"), json!(0), json!(792), Value::Null];
        let mut c = Bookmark::at("C", 3);
        c.kids = vec![d];
        let mut a = Bookmark::at("A", 1);
        a.open = true;
        a.kids = vec![Bookmark::at("B", 2), c, Bookmark::at("Solo título", 0)];
        vec![a, Bookmark::at("E", 3)]
    }

    #[test]
    fn outline_update_nests_children_in_document_order_with_counts_and_links() {
        let u = outline_update("1 0 R", &json!({}), 71, &pages(), &nested()).unwrap();
        let objs = &u["qpdf"][1];
        let v = |id: u32| objs[format!("obj:{id} 0 R")]["value"].clone();
        // Numeración en preorden: raíz 72, A 73, B 74, C 75, D 76, «Solo título» 77, E 78.
        assert_eq!(v(72), json!({"/Type": "/Outlines", "/First": "73 0 R", "/Last": "78 0 R", "/Count": 5}), "A abierto muestra B, C y «Solo título»; C cerrado oculta D");
        assert_eq!(v(73), json!({"/Title": "u:A", "/Parent": "72 0 R", "/Next": "78 0 R", "/Dest": ["3 0 R", "/Fit"], "/First": "74 0 R", "/Last": "77 0 R", "/Count": 3}));
        assert_eq!(v(74), json!({"/Title": "u:B", "/Parent": "73 0 R", "/Next": "75 0 R", "/Dest": ["4 0 R", "/Fit"]}));
        assert_eq!(v(75), json!({"/Title": "u:C", "/Parent": "73 0 R", "/Prev": "74 0 R", "/Next": "77 0 R", "/Dest": ["5 0 R", "/Fit"], "/First": "76 0 R", "/Last": "76 0 R", "/Count": -1}));
        assert_eq!(v(76), json!({"/Title": "u:D", "/Parent": "75 0 R", "/Dest": ["5 0 R", "/XYZ", 0, 792, null]}));
        assert_eq!(v(77), json!({"/Title": "u:Solo título", "/Parent": "73 0 R", "/Prev": "75 0 R"}), "sin destino no hay /Dest");
        assert_eq!(v(78), json!({"/Title": "u:E", "/Parent": "72 0 R", "/Prev": "73 0 R", "/Dest": ["5 0 R", "/Fit"]}));
    }

    #[test]
    fn pdf_text_reads_unicode_pdfdoc_and_utf16_strings() {
        assert_eq!(pdf_text("u:Lote ñ").as_deref(), Some("Lote ñ"));
        // «ñandú «1»» en PDFDocEncoding (lo que qpdf escribe cuando el texto cabe en Latin-1).
        assert_eq!(pdf_text("b:f1616e64fa20ab31bb").as_deref(), Some("ñandú «1»"));
        assert_eq!(pdf_text("b:a0").as_deref(), Some("€"));
        assert_eq!(pdf_text("b:83").as_deref(), Some("…"));
        assert_eq!(pdf_text("b:84").as_deref(), Some("—"));
        assert_eq!(pdf_text("b:feff00f1263a").as_deref(), Some("ñ☺"));
        assert_eq!(pdf_text("b:efbbbfc3b1").as_deref(), Some("ñ"));
        assert_eq!(pdf_text("b:zz"), None);
        assert_eq!(pdf_text("b:abc"), None);
        assert_eq!(pdf_text("sin prefijo"), None);
    }

    #[test]
    fn outline_update_with_a_single_bookmark_has_no_prev_or_next() {
        let u = outline_update("1 0 R", &json!({}), 5, &pages(), &marks()[..1]).unwrap();
        let item = &u["qpdf"][1]["obj:7 0 R"]["value"];
        assert!(item.get("/Prev").is_none() && item.get("/Next").is_none(), "{item}");
        assert_eq!(u["qpdf"][1]["obj:6 0 R"]["value"]["/Count"], 1);
    }

    #[test]
    fn outline_update_rejects_pages_outside_the_document_and_empty_lists() {
        let bad = [Bookmark::at("x", 4)];
        assert!(matches!(outline_update("1 0 R", &json!({}), 5, &pages(), &bad), Err(EngineError::Corrupt(_))));
        let zero = [Bookmark::at("x", 0)];
        assert!(outline_update("1 0 R", &json!({}), 5, &pages(), &zero).is_err());
        assert!(outline_update("1 0 R", &json!({}), 5, &pages(), &[]).is_err());
    }

    fn input(p: &str, pw: Option<&str>) -> MergeInput {
        MergeInput { path: p.into(), password: pw.map(Secret::from), pages: 1, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
    }

    #[test]
    fn builds_pages_command_with_per_file_passwords() {
        let args = build_args(
            &[input("a.pdf", None), input("b.pdf", Some("s3cr3t"))],
            Path::new("out.pdf.part"),
        );
        assert_eq!(
            args,
            vec!["--empty", "--pages", "a.pdf", "1-z", "b.pdf", "--password=s3cr3t", "1-z", "--", "out.pdf.part"]
        );
    }

    #[test]
    fn builds_the_page_selector_from_the_ranges_of_each_input() {
        let mut a = input("a.pdf", None);
        a.pages = 10;
        a.ranges = vec![crate::engine::PageRange { from: 1, to: 3 }, crate::engine::PageRange { from: 5, to: 5 }, crate::engine::PageRange { from: 7, to: 10 }];
        let mut b = input("b.pdf", Some("s3cr3t"));
        b.pages = 100;
        b.ranges = vec![crate::engine::PageRange { from: 1, to: 40 }];
        let args = build_args(&[a, b, input("c.pdf", None)], Path::new("out.pdf.part"));
        assert_eq!(
            args,
            vec!["--empty", "--pages", "a.pdf", "1-3,5,7-z", "b.pdf", "--password=s3cr3t", "1-40", "c.pdf", "1-z", "--", "out.pdf.part"]
        );
    }

    /// qpdf cuenta un original abierto por otro programa como «Permission denied»: se distingue de un permiso real sondeando el archivo.
    #[cfg(windows)]
    #[test]
    fn a_permission_denied_on_an_input_held_open_by_another_program_is_a_lock() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let held = dir.path().join("ocupado.pdf");
        std::fs::write(&held, b"%PDF-").unwrap();
        let free = dir.path().join("libre.pdf");
        std::fs::write(&free, b"%PDF-").unwrap();
        let raw = |p: &std::path::Path| format!("qpdf: open {}: Permission denied", p.display());
        let inputs = [input(&held.to_string_lossy(), None), input(&free.to_string_lossy(), None)];
        // Sin nadie reteniéndolo es un permiso de verdad.
        assert!(!merge_failure_for(&raw(&held), &inputs).is_lock());
        let _hold = std::fs::OpenOptions::new().read(true).share_mode(0).open(&held).unwrap();
        assert!(merge_failure_for(&raw(&held), &inputs).is_lock());
        assert!(!merge_failure_for(&raw(&free), &inputs).is_lock(), "el que no está retenido sigue siendo un permiso");
    }

    #[test]
    fn a_write_failure_is_not_reported_as_a_damaged_pdf() {
        for raw in [
            "qpdf: open C:/out/Lote_001_p2.pdf.part: Permission denied",
            "qpdf: write error: No space left on device",
            "qpdf: open out.part: Access is denied.",
        ] {
            let e = merge_failure(raw);
            assert!(matches!(e, EngineError::Io(_)), "{raw}: {e:?}");
            assert!(e.to_string().contains("carpeta de destino"), "{e}");
            assert!(!e.to_string().contains("dañado"), "{e}");
        }
        // Un fallo de lectura del documento sí es un PDF dañado.
        assert!(matches!(merge_failure("qpdf: a.pdf: can't find startxref"), EngineError::Corrupt(_)));
    }

    #[test]
    fn redact_covers_full_argument_and_bare_password() {
        let inputs = [input("a.pdf", Some("s3cr3t")), input("b.pdf", Some("s3cr3t-largo")), input("c.pdf", None)];
        let text = "qpdf: b.pdf: invalid argument --password=s3cr3t-largo; clave s3cr3t sola";
        let r = redact(text, &inputs);
        assert!(!r.contains("s3cr3t"), "quedó rastro: {r}");
        assert!(!r.contains("largo"), "quedó rastro de la contraseña larga: {r}");
        assert!(r.contains("b.pdf"));
    }

    #[test]
    fn redact_ignores_empty_passwords() {
        let inputs = [input("a.pdf", Some(""))];
        assert_eq!(redact("sin cambios", &inputs), "sin cambios");
    }

    #[test]
    fn rejects_arguments_with_line_breaks_because_they_cannot_go_in_an_args_file() {
        // Un salto de línea partiría el argumento en dos dentro del archivo de argumentos.
        let m = QpdfMerger::new(PathBuf::from("no-importa.exe"));
        for bad in [input("a.pdf", Some("cl\nave")), input("a\r.pdf", None)] {
            let err = m.merge(&[bad], Path::new("o.pdf.part")).unwrap_err();
            assert!(matches!(err, EngineError::Io(_)), "{err:?}");
            assert!(!err.to_string().contains("cl\nave"));
        }
    }

    #[test]
    fn args_file_holds_one_argument_per_line_and_is_removed_on_drop() {
        let args = vec!["--empty".to_string(), "con espacio ñ.pdf".to_string(), "--password=a b\"c'#".to_string()];
        let file = ArgsFile::create(&args).unwrap();
        let path = file.path().to_path_buf();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "--empty\ncon espacio ñ.pdf\n--password=a b\"c'#\n");
        drop(file);
        assert!(!path.exists(), "el archivo de argumentos debe borrarse");
    }

    /// «qpdf» de mentira que tarda unos segundos en terminar, para probar el tiempo límite y cancelar.
    fn hanging_exe(dir: &Path) -> PathBuf {
        let p = dir.join("cuelga.cmd");
        fs::write(&p, "@echo off\r\nping -n 8 127.0.0.1 >nul\r\n").unwrap();
        p
    }

    #[test]
    fn a_hung_qpdf_is_killed_after_the_timeout() {
        let t = tempfile::tempdir().unwrap();
        let m = QpdfMerger::new(hanging_exe(t.path())).with_timeout(Duration::from_millis(300));
        let started = std::time::Instant::now();
        let err = m.merge(&[input("a.pdf", Some("S3cr3t"))], &t.path().join("o.pdf.part")).unwrap_err();
        assert!(matches!(err, EngineError::Timeout(_)), "{err:?}");
        assert!(started.elapsed() < Duration::from_secs(4), "tardó {:?}", started.elapsed());
        assert!(!err.to_string().contains("S3cr3t"));
    }

    #[test]
    fn cancelling_stops_qpdf_in_the_middle_of_a_lot() {
        use std::sync::atomic::AtomicBool;
        let t = tempfile::tempdir().unwrap();
        let m = QpdfMerger::new(hanging_exe(t.path()));
        let cancel = std::sync::Arc::new(AtomicBool::new(false));
        let flag = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            flag.store(true, Ordering::SeqCst);
        });
        let started = std::time::Instant::now();
        let err = m.merge_cancellable(&[input("a.pdf", None)], &t.path().join("o.pdf.part"), &cancel).unwrap_err();
        assert_eq!(err, EngineError::Cancelled);
        assert!(started.elapsed() < Duration::from_secs(4), "tardó {:?}", started.elapsed());
    }

    #[test]
    fn a_cancel_requested_before_starting_never_launches_qpdf() {
        use std::sync::atomic::AtomicBool;
        // El ejecutable no existe: si se intentara lanzar, el error sería de E/S, no «cancelado».
        let m = QpdfMerger::new(PathBuf::from("no-existe-qpdf.exe"));
        let err = m.merge_cancellable(&[input("a.pdf", None)], Path::new("o.pdf.part"), &AtomicBool::new(true)).unwrap_err();
        assert_eq!(err, EngineError::Cancelled);
    }

    #[test]
    fn encryption_is_found_in_the_head_or_tail_of_a_large_file() {
        let t = tempfile::tempdir().unwrap();
        let filler = vec![b'x'; 3 << 20];
        let write = |name: &str, head: &[u8], tail: &[u8]| {
            let p = t.path().join(name);
            fs::write(&p, [head, &filler, tail].concat()).unwrap();
            p
        };
        // PDFs linealizados: el tráiler con /Encrypt está al principio, a más de 1 MiB del final.
        assert!(declares_encryption(&write("cabeza.pdf", b"%PDF-1.7 trailer << /Encrypt 9 0 R >>", b"%%EOF")));
        assert!(declares_encryption(&write("cola.pdf", b"%PDF-1.7", b"trailer << /Encrypt 9 0 R >> %%EOF")));
        assert!(!declares_encryption(&write("plano.pdf", b"%PDF-1.7", b"%%EOF")));
    }

    #[test]
    fn remove_orphans_deletes_only_old_args_files_of_ours() {
        use std::time::Duration;
        let dir = tempfile::tempdir().unwrap();
        let old = SystemTime::now() - Duration::from_secs(7200);
        let make = |name: &str, mtime: SystemTime| {
            let p = dir.path().join(name);
            fs::write(&p, "--password=x\n").unwrap();
            fs::File::options().write(true).open(&p).unwrap().set_modified(mtime).unwrap();
            p
        };
        let orphan = make("vali-qpdf-1-2-3.args", old);
        let recent = make("vali-qpdf-4-5-6.args", SystemTime::now()); // de otra instancia en curso
        let foreign = make("otro.args", old); // no es nuestro
        let foreign_pdf = make("vali-qpdf-1-2-3.pdf", old);
        assert_eq!(ArgsFile::remove_orphans(dir.path(), Duration::from_secs(3600)), 1);
        assert!(!orphan.exists());
        assert!(recent.exists() && foreign.exists() && foreign_pdf.exists());
    }

    #[test]
    fn args_files_get_distinct_names() {
        let a = ArgsFile::create(&["x".to_string()]).unwrap();
        let b = ArgsFile::create(&["x".to_string()]).unwrap();
        assert_ne!(a.path(), b.path());
    }

    /// «qpdf» de mentira que apunta en un archivo con qué línea de comandos lo llamaron y falla.
    fn recording_exe(dir: &Path) -> PathBuf {
        let p = dir.join("graba.cmd");
        let script = ["@echo off", "echo %* > \"%~dp0linea.txt\"", "echo fallo con la clave clave-e2e 1>&2", "exit /b 2", ""].join("\r\n");
        fs::write(&p, script).unwrap();
        p
    }

    #[test]
    fn encrypting_never_puts_the_password_on_the_command_line_nor_in_the_error() {
        use crate::engine::{EncryptSpec, PdfMerger};
        let t = tempfile::tempdir().unwrap();
        let pdf = t.path().join("o.pdf.part");
        fs::write(&pdf, b"%PDF-1.7").unwrap();
        let spec: EncryptSpec = serde_json::from_str(r#"{"user":"clave-e2e","owner":"-clave-e2e","print":true}"#).unwrap();
        let m = QpdfMerger::new(recording_exe(t.path()));
        let err = m.encrypt(&pdf, &spec, &std::sync::atomic::AtomicBool::new(false)).unwrap_err();
        let line = fs::read_to_string(t.path().join("linea.txt")).unwrap();
        assert!(!line.contains("clave-e2e"), "la clave no puede ir en la línea de comandos: {line}");
        assert!(line.contains("--job-json-file="), "{line}");
        let text = format!("{err:?} {err}");
        assert!(!text.contains("clave-e2e"), "ni en el error: {text}");
        assert!(!t.path().join("o.pdf.part2").exists());
    }

    #[test]
    fn args_file_accepts_an_empty_line_and_keeps_leading_spaces() {
        let file = ArgsFile::create(&["--a".to_string(), String::new(), "  b".to_string()]).unwrap();
        assert_eq!(fs::read_to_string(file.path()).unwrap(), "--a\n\n  b\n");
    }

    #[test]
    fn merge_reports_missing_exe_without_leaking_password() {
        let m = QpdfMerger::new(PathBuf::from("no-existe-qpdf.exe"));
        let err = m
            .merge(&[input("a.pdf", Some("s3cr3t"))], Path::new("o.pdf.part"))
            .unwrap_err();
        assert!(!err.to_string().contains("s3cr3t"));
        assert!(matches!(err, EngineError::Io(_)));
    }
}
