//! PDFs de práctica para la bienvenida: archivos pequeños y reales (uno cifrado, uno dañado) que permiten
//! recorrer el flujo completo sin tocar los datos del usuario.
use crate::i18n::Msg;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Contraseña del PDF cifrado de práctica; se muestra al usuario en pantalla.
pub const PASSWORD: &str = "ejemplo123";
pub const FOLDER: &str = "Vali-PDF-Batcher-ejemplo";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleSet {
    pub paths: Vec<String>,
    pub password: String,
    /// Nombre del PDF que pedirá contraseña.
    pub encrypted: String,
    /// Nombre del PDF que no se puede abrir.
    pub damaged: String,
    /// Carpeta de salida sugerida cuando el usuario aún no eligió destino.
    pub destination: String,
}

/// PDF mínimo y válido de `pages` páginas; cada una lleva el texto «<etiqueta> p<n>».
fn build_pdf(label: &str, pages: usize) -> Vec<u8> {
    let page_id = |i: usize| 4 + i;
    let content_id = |i: usize| 4 + pages + i;
    let mut objs: Vec<(usize, String)> = vec![
        (1, "<< /Type /Catalog /Pages 2 0 R >>".into()),
        (
            2,
            format!(
                "<< /Type /Pages /Kids [{}] /Count {pages} >>",
                (0..pages).map(|i| format!("{} 0 R", page_id(i))).collect::<Vec<_>>().join(" ")
            ),
        ),
        (3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into()),
    ];
    for i in 0..pages {
        objs.push((
            page_id(i),
            format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>", content_id(i)),
        ));
    }
    for i in 0..pages {
        let text = format!("BT /F1 24 Tf 60 760 Td ({label} p{}) Tj ET", i + 1);
        objs.push((content_id(i), format!("<< /Length {} >>\nstream\n{text}\nendstream", text.len())));
    }
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (id, body) in &objs {
        offsets.push(out.len());
        out.extend_from_slice(format!("{id} 0 obj\n{body}\nendobj\n").as_bytes());
    }
    let size = objs.len() + 1;
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {size}\n0000000000 65535 f \n").as_bytes());
    for o in offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    out
}

fn write(dir: &Path, name: &str, label: &str, pages: usize) -> Result<PathBuf, String> {
    let path = dir.join(name);
    fs::write(&path, build_pdf(label, pages)).map_err(|e| Msg::new("engine.sample.create").with("name", name).with("detail", e).ipc())?;
    Ok(path)
}

fn encrypt(qpdf: &Path, from: &Path, to: &Path) -> Result<(), String> {
    let mut cmd = Command::new(qpdf);
    cmd.args(["--encrypt", PASSWORD, PASSWORD, "256", "--"]).arg(from).arg(to);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // sin ventana de consola
    }
    let out = cmd.output().map_err(|e| Msg::new("engine.sample.launchQpdf").with("detail", e).ipc())?;
    // qpdf devuelve 3 si solo hubo avisos; el archivo sigue siendo válido.
    match out.status.code() {
        Some(0 | 3) => Ok(()),
        _ => Err(Msg::new("engine.sample.encryptFailed").with("detail", String::from_utf8_lossy(&out.stderr).trim()).ipc()),
    }
}

/// Crea (o recrea) los PDFs de práctica dentro de `dir`: tres normales (50 páginas entre los tres),
/// uno cifrado de 10 páginas y uno dañado. Desbloqueado el cifrado hay 60 páginas, o sea dos lotes con límite 50.
pub fn create(dir: &Path, qpdf: &Path) -> Result<SampleSet, String> {
    fs::create_dir_all(dir).map_err(|e| Msg::new("engine.sample.prepareDir").with("detail", e).ipc())?;
    let encrypted = "03_pedido_GLOBEX_cifrado.pdf";
    let damaged = "05_informe_danado.pdf";
    let mut paths = vec![
        write(dir, "01_contrato_ACME.pdf", "Contrato ACME", 20)?,
        write(dir, "02_informe_ventas.pdf", "Informe de ventas", 18)?,
    ];
    let plain = write(dir, "tmp_sin_cifrar.pdf", "Pedido GLOBEX", 10)?;
    let locked = dir.join(encrypted);
    let result = encrypt(qpdf, &plain, &locked);
    let _ = fs::remove_file(&plain);
    result?;
    paths.push(locked);
    paths.push(write(dir, "04_factura_diciembre.pdf", "Factura diciembre", 12)?);
    // Dañado: se corta a la mitad, así que PDFium no puede reconstruirlo.
    let bytes = build_pdf("Informe", 5);
    let dmg = dir.join(damaged);
    fs::write(&dmg, &bytes[..bytes.len() / 2]).map_err(|e| Msg::new("engine.sample.create").with("name", damaged).with("detail", e).ipc())?;
    paths.push(dmg);

    let destination = dir.join("salida").to_string_lossy().into_owned();
    Ok(SampleSet {
        paths: paths.iter().map(|p| p.to_string_lossy().into_owned()).collect(),
        password: PASSWORD.into(),
        encrypted: encrypted.into(),
        damaged: damaged.into(),
        destination,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_pdf_has_the_requested_pages_and_a_valid_header() {
        let b = build_pdf("X", 7);
        assert!(b.starts_with(b"%PDF-1.4"));
        let text = String::from_utf8_lossy(&b);
        assert_eq!(text.matches("/Type /Page ").count(), 7);
        assert!(text.contains("(X p7)"));
    }
}
