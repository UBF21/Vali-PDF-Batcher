//! Utilidades compartidas por las pruebas con los motores reales (pdfium.dll y qpdf).
//!
//! Los binarios están excluidos de git (ver docs/spike-motor-pdf.md): si faltan, `engines()` devuelve
//! `None` y cada prueba se salta sin fallar, para que CI o una máquina nueva no se pongan en rojo.
#![allow(dead_code)]
#[cfg(windows)]
pub mod cloud_provider;
pub mod exotic;
pub mod norm;
pub mod rawpdf;
pub mod render;
pub mod sizes;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use vali_pdf_batcher_lib::engine::{pdfium::PdfiumReader, qpdf::QpdfMerger};

pub fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub struct Engines {
    pub reader: PdfiumReader,
    pub qpdf: PathBuf,
}

impl Engines {
    pub fn merger(&self) -> QpdfMerger {
        QpdfMerger::new(self.qpdf.clone())
    }
}

/// Disposición instalada si existe (`target/<perfil>`: la que usa la app), y si no la de desarrollo.
/// PDFium se enlaza una sola vez por proceso, así que el lector es único y compartido.
pub fn engines() -> Option<&'static Engines> {
    static ENGINES: OnceLock<Option<Engines>> = OnceLock::new();
    ENGINES
        .get_or_init(|| {
            if !cfg!(windows) {
                eprintln!("saltada: los binarios descargados son de Windows");
                return None;
            }
            let mut layouts = Vec::new();
            if let Some(exe) = option_env!("CARGO_BIN_EXE_Vali-PDF-Batcher") {
                if let Some(dir) = Path::new(exe).parent() {
                    layouts.push((dir.join("resources"), dir.join("qpdf.exe")));
                }
            }
            layouts.push((manifest().join("resources"), manifest().join("binaries/qpdf-x86_64-pc-windows-msvc.exe")));
            let (res, qpdf) = layouts.into_iter().find(|(r, q)| r.join("pdfium.dll").is_file() && q.is_file())?;
            let reader = PdfiumReader::new(&res).unwrap_or_else(|e| panic!("no carga PDFium en {}: {e}", res.display()));
            Some(Engines { reader, qpdf })
        })
        .as_ref()
}

/// Atajo: devuelve los motores o sale de la prueba con un aviso.
#[macro_export]
macro_rules! require_engines {
    () => {
        match common::engines() {
            Some(e) => e,
            None => {
                eprintln!("saltada: no hay binarios descargados (docs/spike-motor-pdf.md)");
                return;
            }
        }
    };
}

// ---------------------------------------------------------------------------------------------
// Generador de PDFs sintéticos
// ---------------------------------------------------------------------------------------------

/// Descripción de un PDF sintético. Cada página lleva el texto `«<etiqueta> p<n>»`.
#[derive(Clone)]
pub struct Spec {
    pub label: String,
    pub pages: usize,
    /// Enlace interno de la página 1 a la última página.
    pub link: bool,
    /// Campo de formulario de texto `(nombre, valor)` en la página 1.
    pub field: Option<(String, String)>,
    /// Un marcador por página (el árbol de outlines de origen).
    pub outline: bool,
    /// Con `outline`: cada marcador de página lleva además un hijo («hijo N») con destino `/XYZ`.
    pub nested: bool,
    /// Páginas (desde 1) sin ningún objeto: ni texto ni anotaciones.
    pub blank: Vec<usize>,
    /// Páginas sin objetos pero con una anotación de enlace invisible (sin tinta).
    pub blank_with_link: Vec<usize>,
    /// Páginas con una sola línea corta de texto pequeño.
    pub faint: Vec<usize>,
}

impl Spec {
    pub fn new(label: &str, pages: usize) -> Self {
        Self { label: label.into(), pages, link: false, field: None, outline: false, nested: false, blank: Vec::new(), blank_with_link: Vec::new(), faint: Vec::new() }
    }
    pub fn with_link(mut self) -> Self {
        self.link = true;
        self
    }
    pub fn with_field(mut self, name: &str, value: &str) -> Self {
        self.field = Some((name.into(), value.into()));
        self
    }
    pub fn with_blank(mut self, pages: &[usize]) -> Self {
        self.blank = pages.to_vec();
        self
    }
    pub fn with_blank_link(mut self, pages: &[usize]) -> Self {
        self.blank_with_link = pages.to_vec();
        self
    }
    pub fn with_faint(mut self, pages: &[usize]) -> Self {
        self.faint = pages.to_vec();
        self
    }
    pub fn with_outline(mut self) -> Self {
        self.outline = true;
        self
    }
    pub fn with_nested_outline(mut self) -> Self {
        self.outline = true;
        self.nested = true;
        self
    }
}

/// PDF con xref y offsets correctos (válido para qpdf sin reparaciones y para PDFium).
pub fn build_pdf(spec: &Spec) -> Vec<u8> {
    assert!(spec.pages >= 1 || !spec.link);
    let n = spec.pages;
    // Numeración: 1 catálogo, 2 árbol de páginas, 3 fuente, 4..4+n páginas, luego contenidos y extras.
    let page_id = |i: usize| 4 + i;
    let content_id = |i: usize| 4 + n + i;
    let mut next = 4 + 2 * n;
    let mut objs: Vec<(usize, String)> = Vec::new();

    let mut extra_page_entries: Vec<Vec<String>> = vec![Vec::new(); n];
    let mut catalog_extra = String::new();

    if spec.link && n >= 1 {
        let id = next;
        next += 1;
        objs.push((id, format!("<< /Type /Annot /Subtype /Link /Rect [10 10 100 50] /Border [0 0 0] /Dest [{} 0 R /Fit] >>", page_id(n - 1))));
        extra_page_entries[0].push(format!("{id} 0 R"));
    }
    for &p in &spec.blank_with_link {
        let id = next;
        next += 1;
        objs.push((id, "<< /Type /Annot /Subtype /Link /Rect [10 10 100 50] /Border [0 0 0] >>".to_string()));
        extra_page_entries[p - 1].push(format!("{id} 0 R"));
    }
    if let Some((name, value)) = &spec.field {
        let id = next;
        next += 1;
        objs.push((
            id,
            format!(
                "<< /Type /Annot /Subtype /Widget /FT /Tx /T ({name}) /V ({value}) /Rect [10 120 150 150] /P {} 0 R /DA (/F1 12 Tf 0 g) >>",
                page_id(0)
            ),
        ));
        extra_page_entries[0].push(format!("{id} 0 R"));
        catalog_extra.push_str(&format!(" /AcroForm << /Fields [{id} 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >>"));
    }
    if spec.outline {
        let root = next;
        let first = next + 1;
        let kids = if spec.nested { n } else { 0 };
        let count = n + kids;
        objs.push((root, format!("<< /Type /Outlines /First {first} 0 R /Last {} 0 R /Count {count} >>", first + n - 1)));
        for i in 0..n {
            let id = first + i;
            let prev = if i > 0 { format!(" /Prev {} 0 R", id - 1) } else { String::new() };
            let nxt = if i + 1 < n { format!(" /Next {} 0 R", id + 1) } else { String::new() };
            let child = if spec.nested { format!(" /First {} 0 R /Last {} 0 R /Count 1", first + n + i, first + n + i) } else { String::new() };
            objs.push((
                id,
                format!("<< /Title ({} marcador {}) /Parent {root} 0 R /Dest [{} 0 R /Fit]{prev}{nxt}{child} >>", spec.label, i + 1, page_id(i)),
            ));
            if spec.nested {
                objs.push((
                    first + n + i,
                    format!("<< /Title ({} hijo {}) /Parent {id} 0 R /Dest [{} 0 R /XYZ 10 190 null] >>", spec.label, i + 1, page_id(i)),
                ));
            }
        }
        catalog_extra.push_str(&format!(" /Outlines {root} 0 R"));
    }

    let mut all: Vec<(usize, String)> = vec![
        (1, format!("<< /Type /Catalog /Pages 2 0 R{catalog_extra} >>")),
        (
            2,
            format!(
                "<< /Type /Pages /Kids [{}] /Count {n} >>",
                (0..n).map(|i| format!("{} 0 R", page_id(i))).collect::<Vec<_>>().join(" ")
            ),
        ),
        (3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into()),
    ];
    for (i, entries) in extra_page_entries.iter().enumerate() {
        let annots = if entries.is_empty() {
            String::new()
        } else {
            format!(" /Annots [{}]", entries.join(" "))
        };
        all.push((
            page_id(i),
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R{annots} >>",
                content_id(i)
            ),
        ));
    }
    for i in 0..n {
        let text = if spec.blank.contains(&(i + 1)) || spec.blank_with_link.contains(&(i + 1)) {
            String::new()
        } else if spec.faint.contains(&(i + 1)) {
            "BT /F1 6 Tf 20 100 Td (fin) Tj ET".to_string()
        } else {
            format!("BT /F1 12 Tf 20 100 Td ({} p{}) Tj ET", spec.label, i + 1)
        };
        all.push((content_id(i), format!("<< /Length {} >>\nstream\n{text}\nendstream", text.len())));
    }
    all.extend(objs);
    all.sort_by_key(|(id, _)| *id);

    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (id, body) in &all {
        offsets.push(out.len());
        out.extend_from_slice(format!("{id} 0 obj\n{body}\nendobj\n").as_bytes());
    }
    let size = all.len() + 1;
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {size}\n0000000000 65535 f \n").as_bytes());
    for o in offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    out
}

pub fn write_spec(dir: &Path, name: &str, spec: &Spec) -> PathBuf {
    let p = dir.join(name);
    fs::write(&p, build_pdf(spec)).unwrap();
    p
}

pub fn write_pdf(dir: &Path, name: &str, pages: usize) -> PathBuf {
    write_spec(dir, name, &Spec::new(name, pages))
}

/// PDF sin ninguna página (árbol de páginas vacío).
pub fn zero_page_pdf() -> Vec<u8> {
    let objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [] /Count 0 >>"];
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, body) in objs.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(b"xref\n0 3\n0000000000 65535 f \n");
    for o in offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(format!("trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    out
}

// ---------------------------------------------------------------------------------------------
// Invocaciones directas a qpdf (herramienta de preparación y de verificación independiente)
// ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
pub enum Enc {
    Rc4_40,
    Rc4_128,
    Aes128,
    Aes256,
}

impl Enc {
    pub const ALL: [Enc; 4] = [Enc::Rc4_40, Enc::Rc4_128, Enc::Aes128, Enc::Aes256];
}

/// Ejecuta qpdf y devuelve (código de salida, stdout+stderr).
pub fn run_qpdf(qpdf: &Path, args: &[&str]) -> (i32, String) {
    let out = Command::new(qpdf).args(args).output().expect("no se pudo ejecutar qpdf");
    (
        out.status.code().unwrap_or(-1),
        format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
    )
}

/// Cifra `src` en `dst` con contraseña de usuario `user` y de propietario `owner`.
pub fn encrypt(qpdf: &Path, src: &Path, dst: &Path, user: &str, owner: &str, enc: Enc) {
    // RC4 es débil y qpdf se niega a escribirlo sin este permiso; aquí solo se fabrican PDFs de prueba.
    let mut args: Vec<String> = vec!["--allow-weak-crypto".into(), "--encrypt".into(), user.into(), owner.into()];
    match enc {
        Enc::Rc4_40 => args.push("40".into()),
        Enc::Rc4_128 => {
            args.push("128".into());
            args.push("--use-aes=n".into());
        }
        Enc::Aes128 => {
            args.push("128".into());
            args.push("--use-aes=y".into());
        }
        Enc::Aes256 => args.push("256".into()),
    }
    args.push("--".into());
    args.push(src.to_string_lossy().into_owned());
    args.push(dst.to_string_lossy().into_owned());
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, text) = run_qpdf(qpdf, &refs);
    assert!(code == 0 || code == 3, "qpdf no pudo cifrar ({enc:?}): {text}");
}

/// Vuelca el PDF en formato QDF (legible, sin compresión ni flujos de objetos) y devuelve su texto.
pub fn qdf(qpdf: &Path, pdf: &Path, password: Option<&str>) -> String {
    let tmp = pdf.with_extension("qdf.pdf");
    let pw = password.map(|p| format!("--password={p}"));
    let mut args: Vec<&str> = vec!["--qdf", "--object-streams=disable"];
    if let Some(p) = &pw {
        args.push(p);
    }
    let (src, dst) = (pdf.to_string_lossy().into_owned(), tmp.to_string_lossy().into_owned());
    args.push(&src);
    args.push(&dst);
    let (code, text) = run_qpdf(qpdf, &args);
    assert!(code == 0 || code == 3, "qpdf no pudo volcar {}: {text}", pdf.display());
    let bytes = fs::read(&tmp).unwrap();
    let _ = fs::remove_file(&tmp);
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Estructura del PDF como JSON de qpdf (versión 2): `{"obj:N 0 R": {"value": ...}, ...}`.
pub fn qpdf_objects(qpdf: &Path, pdf: &Path) -> serde_json::Map<String, serde_json::Value> {
    let (code, text) = run_qpdf(qpdf, &["--json=2", "--json-key=qpdf", &pdf.to_string_lossy()]);
    assert!(code == 0 || code == 3, "qpdf --json falló: {text}");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("JSON de qpdf inválido: {e}"));
    v["qpdf"][1].as_object().cloned().expect("sin objetos")
}

/// `"N 0 R"` -> `"obj:N 0 R"`.
pub fn obj_key(r: &str) -> String {
    format!("obj:{r}")
}

/// Referencias de las páginas, en orden (árbol plano, como el que genera qpdf al unir).
pub fn page_refs(objs: &serde_json::Map<String, serde_json::Value>) -> Vec<String> {
    let root = objs
        .values()
        .find(|o| o["value"]["/Type"] == "/Catalog")
        .expect("sin catálogo");
    let pages_ref = root["value"]["/Pages"].as_str().unwrap();
    let mut out = Vec::new();
    collect_pages(objs, pages_ref, &mut out);
    out
}

fn collect_pages(objs: &serde_json::Map<String, serde_json::Value>, r: &str, out: &mut Vec<String>) {
    let node = &objs[&obj_key(r)]["value"];
    if node["/Type"] == "/Pages" {
        for k in node["/Kids"].as_array().unwrap() {
            collect_pages(objs, k.as_str().unwrap(), out);
        }
    } else {
        out.push(r.to_string());
    }
}

/// Posición de `needle` en `hay` o pánico con contexto.
pub fn pos(hay: &str, needle: &str) -> usize {
    hay.find(needle).unwrap_or_else(|| panic!("no aparece «{needle}»"))
}

/// Suma de comprobación sencilla (FNV-1a) para comprobar que un archivo no cambió.
pub fn fingerprint(p: &Path) -> (u64, u64) {
    let bytes = fs::read(p).unwrap();
    let mut h: u64 = 0xcbf29ce484222325;
    for b in &bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    (bytes.len() as u64, h)
}
