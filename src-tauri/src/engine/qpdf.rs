use super::{Bookmark, EngineError, Inspected, MergeInput, PdfMerger, PdfReader, Secret};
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
        a.push("1-z".into());
    }
    a.push("--".into());
    a.push(output.to_string_lossy().into_owned());
    a
}

/// Elimina de un texto de diagnóstico cualquier rastro de las contraseñas:
/// tanto el argumento completo como la contraseña suelta (spec §6.5).
pub fn redact(text: &str, inputs: &[MergeInput]) -> String {
    let mut out = text.to_string();
    // Primero las más largas, para que una contraseña que contenga a otra no quede a medias.
    let mut passwords: Vec<&str> = inputs
        .iter()
        .filter_map(|i| i.password.as_ref().map(Secret::expose))
        .filter(|p| !p.is_empty())
        .collect();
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
            return Err(EngineError::Io("una ruta o contraseña contiene saltos de línea y no se puede pasar a qpdf".into()));
        }
        let mut text = String::new();
        for a in args {
            text.push_str(a);
            text.push('\n');
        }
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
            .map_err(|e| EngineError::Io(format!("no se pudo crear el archivo de argumentos: {e}")))?;
        // Desde aquí el archivo existe: si la escritura falla, `Drop` lo borra.
        let file = Self { path };
        let written = f.write_all(text.as_bytes());
        // El texto lleva las contraseñas: se borra de memoria en cuanto está escrito (o ha fallado).
        text.zeroize();
        written.map_err(|e| EngineError::Io(format!("no se pudo escribir el archivo de argumentos: {e}")))?;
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
}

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
        Self { exe, timeout: DEFAULT_TIMEOUT }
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
            .map_err(|e| EngineError::Io(format!("no se pudo comprobar el resultado con qpdf: {e}")))?;
        let text = String::from_utf8_lossy(&out.stdout);
        match (out.status.code(), text.trim().parse::<u32>()) {
            (Some(0 | 3), Ok(n)) => Ok(n),
            _ => Err(EngineError::Corrupt("el resultado no se pudo leer para comprobar sus páginas".into())),
        }
    }
}

impl PdfMerger for QpdfMerger {
    fn add_bookmarks(&self, pdf: &Path, marks: &[Bookmark]) -> Result<(), EngineError> {
        if marks.is_empty() {
            return Ok(());
        }
        if !(cfg!(windows) && pdf.as_os_str().len() >= LONG_PATH_FROM) {
            return self.write_bookmarks(pdf, marks);
        }
        // Ruta de más de 260 caracteres: se trabaja sobre una copia con nombre corto y se devuelve.
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-marks-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| EngineError::Io(format!("no se pudo preparar la carpeta temporal: {e}")))?;
        let short = dir.join("lote.pdf");
        let result = fs::copy(crate::originals::long(pdf), &short)
            .map_err(|e| EngineError::Io(format!("no se pudo preparar el lote: {e}")))
            .and_then(|_| self.write_bookmarks(&short, marks))
            .and_then(|()| {
                fs::copy(&short, crate::originals::long(pdf)).map(|_| ()).map_err(|e| EngineError::Io(format!("no se pudo guardar los marcadores: {e}")))
            });
        let _ = fs::remove_dir_all(&dir);
        result
    }

    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        self.merge_cancellable(inputs, output, &AtomicBool::new(false))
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
        Some(0 | 3) => serde_json::from_slice(&out.stdout).map_err(|e| EngineError::Corrupt(format!("qpdf devolvió {what} ilegible: {e}"))),
        _ => Err(EngineError::Corrupt(format!("qpdf no pudo leer {what}: {}", String::from_utf8_lossy(&out.stderr).trim()))),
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
            .map_err(|e| EngineError::Io(format!("no se pudo ejecutar qpdf: {e}")))?;
        parse_json_output(&out, what)
    }

    /// Escribe los marcadores en `pdf` con qpdf y los relee para comprobar que quedaron: uno por entrada, con su
    /// título y apuntando a la página pedida. Si algo falla, `pdf` queda como estaba.
    fn write_bookmarks(&self, pdf: &Path, marks: &[Bookmark]) -> Result<(), EngineError> {
        let info = self.qpdf_json(pdf, &["--json-key=pages", "--json-key=qpdf", "--json-object=trailer"], "las páginas")?;
        let pages: Vec<String> = info["pages"]
            .as_array()
            .ok_or_else(|| EngineError::Corrupt("qpdf no listó las páginas".into()))?
            .iter()
            .filter_map(|p| p["object"].as_str().map(str::to_owned))
            .collect();
        let max_id = info["qpdf"][0]["maxobjectid"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .ok_or_else(|| EngineError::Corrupt("qpdf no dio maxobjectid".into()))?;
        let root = info["qpdf"][1]["trailer"]["value"]["/Root"]
            .as_str()
            .ok_or_else(|| EngineError::Corrupt("el PDF no tiene catálogo".into()))?
            .to_owned();
        let root_number = root.split(' ').next().unwrap_or("1");
        let cat = self.qpdf_json(pdf, &["--json-key=qpdf", &format!("--json-object={root_number}")], "el catálogo")?;
        let catalog = cat["qpdf"][1][format!("obj:{root}")]["value"].clone();
        if !catalog.is_object() {
            return Err(EngineError::Corrupt("el catálogo del PDF no se pudo leer".into()));
        }
        let update = outline_update(&root, &catalog, max_id, &pages, marks)?;

        let stem = pdf.as_os_str().to_string_lossy().into_owned();
        let (json_path, marked) = (PathBuf::from(format!("{stem}.marcadores.json")), PathBuf::from(format!("{stem}.marcadores")));
        let run = || -> Result<(), EngineError> {
            let bytes = serde_json::to_vec(&update).map_err(|e| EngineError::Io(e.to_string()))?;
            fs::write(&json_path, bytes).map_err(|e| EngineError::Io(format!("no se pudo preparar los marcadores: {e}")))?;
            let out = self
                .command()
                .arg(pdf)
                .arg(format!("--update-from-json={}", json_path.display()))
                .arg(&marked)
                .output()
                .map_err(|e| EngineError::Io(format!("no se pudo ejecutar qpdf: {e}")))?;
            if !matches!(out.status.code(), Some(0 | 3)) {
                return Err(EngineError::Corrupt(format!("qpdf no pudo escribir los marcadores: {}", String::from_utf8_lossy(&out.stderr).trim())));
            }
            // Releer el resultado: un marcador por documento, con su título y su página.
            let check = self.qpdf_json(&marked, &["--json-key=outlines"], "los marcadores")?;
            let found: Vec<(String, u64)> = check["outlines"]
                .as_array()
                .map(|a| a.iter().map(|o| (o["title"].as_str().unwrap_or_default().to_owned(), o["destpageposfrom1"].as_u64().unwrap_or(0))).collect())
                .unwrap_or_default();
            let expected: Vec<(String, u64)> = marks.iter().map(|m| (m.title.clone(), u64::from(m.page))).collect();
            if found != expected {
                return Err(EngineError::Corrupt("los marcadores escritos no coinciden con los pedidos".into()));
            }
            fs::rename(&marked, pdf).map_err(|e| EngineError::Io(format!("no se pudo guardar los marcadores: {e}")))
        };
        let result = run();
        let _ = fs::remove_file(&json_path);
        let _ = fs::remove_file(&marked);
        result
    }

    /// qpdf no abre rutas de más de 260 caracteres (ni con `\?\`): los originales se enlazan o copian a
    /// una carpeta temporal con nombres cortos, se une allí y el resultado se mueve al destino.
    fn run_staged(&self, inputs: &[MergeInput], output: &Path, cancel: &AtomicBool) -> Result<u32, EngineError> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-stage-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| EngineError::Io(format!("no se pudo preparar la carpeta temporal: {e}")))?;
        let result = (|| {
            let mut staged = Vec::with_capacity(inputs.len());
            for (n, i) in inputs.iter().enumerate() {
                let short = dir.join(format!("{n}.pdf"));
                // Mismo volumen: enlace duro (instantáneo); si no se puede, se copia.
                fs::hard_link(&i.path, &short)
                    .or_else(|_| fs::copy(&i.path, &short).map(|_| ()))
                    .map_err(|e| EngineError::Io(format!("no se pudo preparar un original de ruta larga: {e}")))?;
                staged.push(MergeInput { path: short, ..i.clone() });
            }
            let staged_out = dir.join("salida.pdf");
            let pages = self.run(&staged, &staged_out, cancel)?;
            fs::rename(&staged_out, output)
                .or_else(|_| fs::copy(&staged_out, output).map(|_| ()))
                .map_err(|e| EngineError::Io(format!("no se pudo guardar el resultado: {e}")))?;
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
            .map_err(|e| EngineError::Io(redact(&format!("no se pudo ejecutar qpdf: {e}"), inputs)))?;
        let (stdout, stderr) = (drain(child.stdout.take()), drain(child.stderr.take()));

        let deadline = Instant::now() + self.timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(e) => {
                    let _ = child.kill();
                    return Err(EngineError::Io(redact(&format!("no se pudo vigilar qpdf: {e}"), inputs)));
                }
            }
            let stop = if cancel.load(Ordering::SeqCst) {
                Some(EngineError::Cancelled)
            } else if Instant::now() >= deadline {
                Some(EngineError::Timeout(format!("qpdf superó los {} s y se detuvo", self.timeout.as_secs())))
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
                Err(EngineError::Corrupt(redact(raw.trim(), inputs)))
            }
        }
    }
}

/// JSON de `--update-from-json` que añade un marcador por entrada de `marks`.
///
/// `catalog_ref` es el objeto raíz (`"1 0 R"`) y `catalog` su diccionario actual (qpdf reemplaza el objeto
/// entero, así que se conservan sus claves); `max_id` el mayor número de objeto del archivo (los nuevos van
/// después) y `pages` los objetos de página en orden. Los títulos van como cadenas Unicode (`u:`).
pub fn outline_update(catalog_ref: &str, catalog: &Value, max_id: u32, pages: &[String], marks: &[Bookmark]) -> Result<Value, EngineError> {
    if marks.is_empty() {
        return Err(EngineError::Corrupt("no hay marcadores que escribir".into()));
    }
    let page_of = |m: &Bookmark| {
        usize::try_from(m.page)
            .ok()
            .and_then(|p| p.checked_sub(1))
            .and_then(|i| pages.get(i))
            .ok_or_else(|| EngineError::Corrupt(format!("el marcador «{}» apunta a la página {}, que no existe", m.title, m.page)))
    };
    let root_id = max_id + 1;
    let item_id = |i: usize| root_id + 1 + i as u32;
    let reference = |id: u32| format!("{id} 0 R");
    let mut catalog = catalog.clone();
    catalog["/Outlines"] = reference(root_id).into();
    let mut objects = serde_json::Map::new();
    objects.insert(format!("obj:{catalog_ref}"), json!({ "value": catalog }));
    objects.insert(
        format!("obj:{}", reference(root_id)),
        json!({ "value": { "/Type": "/Outlines", "/First": reference(item_id(0)), "/Last": reference(item_id(marks.len() - 1)), "/Count": marks.len() } }),
    );
    for (i, m) in marks.iter().enumerate() {
        let mut item = json!({ "/Title": format!("u:{}", m.title), "/Parent": reference(root_id), "/Dest": [page_of(m)?, "/Fit"] });
        if i > 0 {
            item["/Prev"] = reference(item_id(i - 1)).into();
        }
        if i + 1 < marks.len() {
            item["/Next"] = reference(item_id(i + 1)).into();
        }
        objects.insert(format!("obj:{}", reference(item_id(i))), json!({ "value": item }));
    }
    Ok(json!({ "version": 2, "qpdf": [{ "jsonversion": 2 }, Value::Object(objects)] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marks() -> Vec<Bookmark> {
        vec![Bookmark { title: "Factura ñ 1".into(), page: 1 }, Bookmark { title: "Dos".into(), page: 3 }]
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

    #[test]
    fn outline_update_with_a_single_bookmark_has_no_prev_or_next() {
        let u = outline_update("1 0 R", &json!({}), 5, &pages(), &marks()[..1]).unwrap();
        let item = &u["qpdf"][1]["obj:7 0 R"]["value"];
        assert!(item.get("/Prev").is_none() && item.get("/Next").is_none(), "{item}");
        assert_eq!(u["qpdf"][1]["obj:6 0 R"]["value"]["/Count"], 1);
    }

    #[test]
    fn outline_update_rejects_pages_outside_the_document_and_empty_lists() {
        let bad = [Bookmark { title: "x".into(), page: 4 }];
        assert!(matches!(outline_update("1 0 R", &json!({}), 5, &pages(), &bad), Err(EngineError::Corrupt(_))));
        let zero = [Bookmark { title: "x".into(), page: 0 }];
        assert!(outline_update("1 0 R", &json!({}), 5, &pages(), &zero).is_err());
        assert!(outline_update("1 0 R", &json!({}), 5, &pages(), &[]).is_err());
    }

    fn input(p: &str, pw: Option<&str>) -> MergeInput {
        MergeInput { path: p.into(), password: pw.map(Secret::from), pages: 1, size: None, modified: None }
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
