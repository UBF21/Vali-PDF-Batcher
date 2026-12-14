//! Pasos de qpdf sobre el PDF ya unido: cifrado de salida (spec D) y comprobaciones de la verificación (spec H).
//!
//! Regla común: ninguna clave viaja por la línea de comandos. El cifrado lleva las claves en un trabajo JSON temporal privado y las
//! comprobaciones con clave ponen `--password=…` en un archivo de argumentos; ambos se borran siempre (`ArgsFile::drop`). Todo texto de
//! diagnóstico pasa por `redact_secrets` antes de salir. Las comprobaciones son de solo lectura.
use super::*;
use crate::engine::EncryptSpec;
use std::process::Command;

/// Lo que devuelve una ejecución de qpdf: código de salida y los dos textos ya sin claves.
pub(super) struct Run {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Borra el archivo al soltarlo (el `.part2` del cifrado, ante cualquier salida).
struct Remove(PathBuf);

impl Drop for Remove {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

impl QpdfMerger {
    /// Lanza `cmd` y espera con plazo, cancelación y tuberías vaciadas en hilos (como `run`). Los textos que salen no llevan `secrets`.
    pub(super) fn exec(&self, cmd: &mut Command, cancel: &AtomicBool, secrets: &[&str]) -> Result<Run, EngineError> {
        if cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| match classify::os_msg(&e) {
            Some(m) => EngineError::Io(Detail::Coded(m)),
            None => EngineError::Io(Detail::new("qpdfLaunch").with("detail", redact_secrets(&e.to_string(), secrets))),
        })?;
        let (stdout, stderr) = (drain(child.stdout.take()), drain(child.stderr.take()));
        let deadline = Instant::now() + self.timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(e) => {
                    let _ = child.kill();
                    return Err(EngineError::Io(Detail::new("qpdfWatch").with("detail", redact_secrets(&e.to_string(), secrets))));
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
                let _ = child.kill();
                let _ = child.wait();
                return Err(err);
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        let text = |h: std::thread::JoinHandle<Vec<u8>>| redact_secrets(&String::from_utf8_lossy(&h.join().unwrap_or_default()), secrets);
        Ok(Run { code: status.code().unwrap_or(-1), stdout: text(stdout), stderr: text(stderr) })
    }

    /// qpdf con `args` sobre `pdf`, con `--password=…` dentro de un archivo de argumentos si hay clave (nunca en la línea de comandos).
    pub(super) fn run_on(&self, pdf: &Path, password: Option<&str>, args: &[&str]) -> Result<Run, EngineError> {
        let mut lines: Vec<String> = Vec::with_capacity(args.len() + 2);
        if let Some(p) = password {
            lines.push(format!("--password={p}"));
        }
        lines.extend(args.iter().map(|a| (*a).to_owned()));
        lines.push(pdf.to_string_lossy().into_owned());
        let file = ArgsFile::create(&lines);
        lines.iter_mut().for_each(Zeroize::zeroize);
        let file = file?;
        let mut cmd = self.command();
        cmd.args(file.command_line());
        self.exec(&mut cmd, &AtomicBool::new(false), &password.into_iter().collect::<Vec<_>>())
    }

    /// Ejecuta `f` sobre `pdf`, o sobre una copia de nombre corto si su ruta pasa de 260 caracteres. Solo lectura: nada vuelve al original.
    pub(super) fn with_short_view<T>(&self, pdf: &Path, f: impl FnOnce(&Path) -> Result<T, EngineError>) -> Result<T, EngineError> {
        if !(cfg!(windows) && pdf.as_os_str().len() >= LONG_PATH_FROM) {
            return f(pdf);
        }
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("vali-view-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).map_err(|e| classify::io_error("tempDir", &e))?;
        let short = dir.join("lote.pdf");
        let result = fs::copy(crate::originals::long(pdf), &short).map_err(|e| classify::io_error("prepareLot", &e)).and_then(|_| f(&short));
        let _ = fs::remove_dir_all(&dir);
        result
    }

    /// Cifra `pdf` en su sitio: escribe `<pdf>2` (junto al `.part`), y solo si qpdf termina bien lo renombra sobre el original, de modo
    /// que un fallo nunca deja el lote a medias ni en claro a medias. Las claves van en un trabajo JSON temporal privado.
    pub(super) fn encrypt_in_place(&self, pdf: &Path, spec: &EncryptSpec, cancel: &AtomicBool) -> Result<(), EngineError> {
        let out = PathBuf::from(format!("{}2", pdf.display()));
        let _cleanup = Remove(out.clone());
        let mut job = crate::encrypt::job_json(spec);
        let file = ArgsFile::create_bytes(&job);
        crate::encrypt::wipe(&mut job);
        let file = file?;
        let secrets: Vec<&str> = [spec.user.as_ref(), spec.owner.as_ref()].into_iter().flatten().map(Secret::expose).collect();
        let mut cmd = self.command();
        cmd.arg(format!("--job-json-file={}", file.path().to_string_lossy())).arg(pdf).arg(&out);
        let run = self.exec(&mut cmd, cancel, &secrets)?;
        if !matches!(run.code, 0 | 3) {
            let raw = format!("{} {}", run.stderr, run.stdout);
            return Err(classify::qpdf_error(raw.trim()).unwrap_or_else(|| EngineError::Corrupt(Detail::new("encryptRun").with("detail", raw.trim()))));
        }
        fs::rename(&out, pdf).map_err(|e| classify::io_error("saveResult", &e))
    }

    /// Comprueba el PDF cifrado: con la clave abre y tiene `pages` páginas, sin la clave no abre (si hay clave de apertura), el cifrado es
    /// AES-256 (R = 6) y los permisos son los pedidos. Lo que `--show-encryption` no diga no se exige (se tolera).
    pub(super) fn verify_encrypted_file(&self, pdf: &Path, spec: &EncryptSpec, pages: u32) -> Result<(), EngineError> {
        let fail = |why: &str| EngineError::Corrupt(Detail::new("encryptCheck").with("detail", why));
        let user = spec.user.as_ref().map(Secret::expose);
        let opened = self.run_on(pdf, user, &["--show-npages"])?;
        let got = opened.stdout.trim().parse::<u32>().ok();
        if !matches!(opened.code, 0 | 3) || got != Some(pages) {
            return Err(fail(&format!("{} / {}", got.map_or_else(|| "?".to_owned(), |g| g.to_string()), pages)));
        }
        if user.is_some() {
            let bare = self.run_on(pdf, None, &["--show-npages"])?;
            if bare.code == 0 || bare.code == 3 || !bare.stderr.to_lowercase().contains("password") {
                return Err(fail("opens without the key"));
            }
        }
        let info = self.run_on(pdf, user, &["--show-encryption"])?;
        if !matches!(info.code, 0 | 3) {
            return Err(fail("show-encryption"));
        }
        match encryption_mismatch(&info.stdout, spec) {
            Some(what) => Err(fail(&what)),
            None => Ok(()),
        }
    }
}

/// Primera discrepancia entre lo que `qpdf --show-encryption` dice y lo pedido (`R = 6`, AES-256 y cada permiso), o `None`. Una línea que
/// qpdf no imprime (otra versión) no se exige.
pub fn encryption_mismatch(text: &str, spec: &EncryptSpec) -> Option<String> {
    let value = |key: &str| text.lines().find_map(|l| l.trim().strip_prefix(key).map(|v| v.trim().trim_start_matches(['=', ':']).trim().to_owned()));
    if let Some(r) = value("R ") {
        if r != "6" {
            return Some(format!("R = {r}"));
        }
    }
    for key in ["stream encryption method:", "string encryption method:", "file encryption method:"] {
        if let Some(m) = text.lines().find_map(|l| l.trim().strip_prefix(key)) {
            if m.trim() != "AESv3" {
                return Some(format!("{key} {}", m.trim()));
            }
        }
    }
    let allowed = |key: &str| text.lines().find_map(|l| l.trim().strip_prefix(key).map(|v| v.trim() == "allowed"));
    let wants = [
        ("print high resolution:", spec.print),
        ("extract for any purpose:", spec.copy),
        ("modify other:", spec.modify),
        ("modify annotations:", spec.annotate),
        ("modify forms:", spec.annotate),
        ("modify document assembly:", spec.assemble),
    ];
    wants.iter().find(|(key, want)| allowed(key).is_some_and(|got| got != *want)).map(|(key, _)| (*key).trim_end_matches(':').to_owned())
}

/// Páginas de destino de todos los marcadores, anidados incluidos, en orden de lectura.
pub fn flatten_targets(marks: &[Bookmark], out: &mut Vec<u32>) {
    for m in marks {
        out.push(m.page);
        flatten_targets(&m.kids, out);
    }
}

impl QpdfMerger {
    /// `qpdf --check`: 0 = sin problemas; 3 = avisos (se devuelven, no fallan); 2 = dañado.
    pub(super) fn check_file(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<String>, EngineError> {
        self.with_short_view(pdf, |p| {
            let run = self.run_on(p, password, &["--check"])?;
            match run.code {
                0 => Ok(Vec::new()),
                3 => {
                    let warnings: Vec<String> = run.stderr.lines().chain(run.stdout.lines()).filter(|l| l.contains("WARNING")).map(|l| l.trim().to_owned()).collect();
                    // Que qpdf tenga que reconstruir la tabla de referencias es un archivo dañado, no un detalle menor: lo que
                    // escribimos nosotros nunca la necesita.
                    if warnings.iter().any(|w| is_damage(w)) {
                        return Err(EngineError::Corrupt(Detail::new("checkFailed").with("detail", first_lines(&warnings.join("
"), 3))));
                    }
                    Ok(warnings)
                }
                _ => {
                    let raw = format!("{} {}", run.stderr, run.stdout);
                    Err(classify::qpdf_error(raw.trim()).unwrap_or_else(|| EngineError::Corrupt(Detail::new("checkFailed").with("detail", first_lines(raw.trim(), 3)))))
                }
            }
        })
    }

    /// Páginas de destino de todos los marcadores del PDF (qpdf `--json-key=outlines`).
    pub(super) fn outline_page_targets(&self, pdf: &Path, password: Option<&str>) -> Result<Vec<u32>, EngineError> {
        self.with_short_view(pdf, |p| {
            let run = self.run_on(p, password, &["--json=2", "--json-key=outlines"])?;
            if !matches!(run.code, 0 | 3) {
                let raw = format!("{} {}", run.stderr, run.stdout);
                return Err(classify::qpdf_error(raw.trim()).unwrap_or_else(|| EngineError::Corrupt(Detail::new("jsonFail_bookmarks").with("detail", first_lines(raw.trim(), 3)))));
            }
            let json: Value = serde_json::from_str(&run.stdout).map_err(|e| EngineError::Corrupt(Detail::new("jsonBad_bookmarks").with("detail", &e)))?;
            let mut out = Vec::new();
            flatten_targets(&parse_outline(&json["outlines"], 0), &mut out);
            Ok(out)
        })
    }
}

/// Avisos de qpdf que delatan un archivo dañado (y no un detalle de estilo): hubo que reconstruirlo.
fn is_damage(warning: &str) -> bool {
    let w = warning.to_ascii_lowercase();
    ["file is damaged", "reconstruct cross-reference", "can't find startxref", "unable to find trailer"].iter().any(|m| w.contains(m))
}

/// Las primeras `n` líneas no vacías de un texto, unidas por « / » (el detalle técnico de un fallo, corto).
fn first_lines(text: &str, n: usize) -> String {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).take(n).collect::<Vec<_>>().join(" / ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_qpdf_had_to_rebuild_is_damaged_but_a_style_warning_is_not() {
        assert!(is_damage("WARNING: x.pdf: file is damaged"));
        assert!(is_damage("WARNING: x.pdf: Attempting to reconstruct cross-reference table"));
        assert!(is_damage("WARNING: x.pdf: can't find startxref"));
        assert!(!is_damage("WARNING: x.pdf (object 4 0, offset 99): dictionary has duplicated key /Foo"));
    }

    fn spec(print: bool, copy: bool, modify: bool, annotate: bool, assemble: bool) -> EncryptSpec {
        serde_json::from_str(&format!(r#"{{"user":"clave-e2e","print":{print},"copy":{copy},"modify":{modify},"annotate":{annotate},"assemble":{assemble}}}"#)).unwrap()
    }

    const OK: &str = "R = 6\nP = -1324\nUser password = clave-e2e\nextract for accessibility: allowed\nextract for any purpose: allowed\nprint low resolution: allowed\nprint high resolution: allowed\nmodify document assembly: not allowed\nmodify forms: allowed\nmodify annotations: allowed\nmodify other: not allowed\nmodify anything: not allowed\nstream encryption method: AESv3\nstring encryption method: AESv3\nfile encryption method: AESv3\n";

    #[test]
    fn the_expected_encryption_report_matches() {
        assert_eq!(encryption_mismatch(OK, &spec(true, true, false, true, false)), None);
    }

    #[test]
    fn a_weaker_cipher_or_revision_is_a_mismatch() {
        assert_eq!(encryption_mismatch(&OK.replace("R = 6", "R = 4"), &spec(true, true, false, true, false)).as_deref(), Some("R = 4"));
        let weak = OK.replace("stream encryption method: AESv3", "stream encryption method: AESv2");
        assert!(encryption_mismatch(&weak, &spec(true, true, false, true, false)).unwrap().contains("AESv2"));
    }

    #[test]
    fn each_permission_that_differs_is_reported() {
        assert_eq!(encryption_mismatch(OK, &spec(false, true, false, true, false)).as_deref(), Some("print high resolution"));
        assert_eq!(encryption_mismatch(OK, &spec(true, false, false, true, false)).as_deref(), Some("extract for any purpose"));
        assert_eq!(encryption_mismatch(OK, &spec(true, true, true, true, false)).as_deref(), Some("modify other"));
        assert_eq!(encryption_mismatch(OK, &spec(true, true, false, false, false)).as_deref(), Some("modify annotations"));
        assert_eq!(encryption_mismatch(OK, &spec(true, true, false, true, true)).as_deref(), Some("modify document assembly"));
    }

    #[test]
    fn lines_the_tool_does_not_print_are_not_required() {
        assert_eq!(encryption_mismatch("", &spec(true, true, true, true, true)), None);
        assert_eq!(encryption_mismatch("R = 6\n", &spec(false, false, false, false, false)), None);
    }

    #[test]
    fn the_nested_bookmark_targets_are_flattened_in_reading_order() {
        let mut deep = Bookmark::at("a", 1);
        deep.kids = vec![Bookmark::at("a1", 2), Bookmark::at("a2", 0)];
        let mut out = Vec::new();
        flatten_targets(&[deep, Bookmark::at("b", 5)], &mut out);
        assert_eq!(out, vec![1, 2, 0, 5]);
    }

    #[test]
    fn first_lines_keeps_the_head_of_the_text() {
        assert_eq!(first_lines("\n a \n\n b\nc\nd", 3), "a / b / c");
    }
}
