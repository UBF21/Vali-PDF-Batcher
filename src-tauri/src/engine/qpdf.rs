use super::{EngineError, MergeInput, PdfMerger};
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn build_args(inputs: &[MergeInput], output: &Path) -> Vec<String> {
    let mut a: Vec<String> = vec!["--empty".into(), "--pages".into()];
    for i in inputs {
        a.push(i.path.to_string_lossy().into_owned());
        if let Some(pw) = &i.password {
            a.push(format!("--password={pw}"));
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
        .filter_map(|i| i.password.as_deref())
        .filter(|p| !p.is_empty())
        .collect();
    passwords.sort_by_key(|p| std::cmp::Reverse(p.len()));
    for pw in passwords {
        out = out.replace(pw, "***");
    }
    out
}

pub struct QpdfMerger {
    exe: PathBuf,
}

impl QpdfMerger {
    pub fn new(exe: PathBuf) -> Self {
        Self { exe }
    }
}

impl PdfMerger for QpdfMerger {
    fn merge(&self, inputs: &[MergeInput], output: &Path) -> Result<u32, EngineError> {
        let mut cmd = Command::new(&self.exe);
        cmd.args(build_args(inputs, output));
        // qpdf es un exe de consola: sin esta marca, cada unión abriría una ventana en builds
        // con windows_subsystem = "windows". 0x0800_0000 = CREATE_NO_WINDOW.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let out = cmd
            .output()
            // El error de E/S del sistema no incluye los argumentos, pero se redacta igualmente.
            .map_err(|e| EngineError::Io(redact(&format!("no se pudo ejecutar qpdf: {e}"), inputs)))?;
        // qpdf devuelve 0 = correcto, 3 = correcto con advertencias, 2 = error.
        match out.status.code() {
            // OJO: el recuento devuelto es la SUMA DE PÁGINAS DE ENTRADA, no se lee del PDF de salida;
            // la comprobación posterior en merge.rs todavía no verifica la salida de forma
            // independiente (prevista para un hito posterior).
            Some(0) | Some(3) => Ok(inputs.iter().map(|i| i.pages).sum()),
            _ => {
                let raw = format!(
                    "{} {}",
                    String::from_utf8_lossy(&out.stderr),
                    String::from_utf8_lossy(&out.stdout)
                );
                Err(EngineError::Corrupt(redact(raw.trim(), inputs)))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(p: &str, pw: Option<&str>) -> MergeInput {
        MergeInput { path: p.into(), password: pw.map(String::from), pages: 1 }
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
    fn merge_reports_missing_exe_without_leaking_password() {
        let m = QpdfMerger::new(PathBuf::from("no-existe-qpdf.exe"));
        let err = m
            .merge(&[input("a.pdf", Some("s3cr3t"))], Path::new("o.pdf.part"))
            .unwrap_err();
        assert!(!err.to_string().contains("s3cr3t"));
        assert!(matches!(err, EngineError::Io(_)));
    }
}
