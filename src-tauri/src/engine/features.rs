//! Lo que PDFium no ve de la firma, el XFA y las capas (spec §17 R2). PDFium da el XFA y las firmas de `/AcroForm /Fields` de primer nivel
//! en la misma apertura del análisis (`pdfium::features_of`); aquí se completa lo demás:
//!
//! - **Capas** (`/Root /OCProperties`): PDFium no las expone.
//! - **Firmas anidadas** (el campo `/FT /Sig` cuelga de `/Kids` de otro campo): `FPDF_GetSignatureCount` no las cuenta (medido en
//!   `tests/avisos_firma_xfa_capas_real.rs`).
//!
//! En dos pasos, para no lanzar qpdf con cada documento:
//! 1. **Filtro barato en Rust** (`prefilter`): busca `/OCProperties` y `/ByteRange` (lo lleva todo valor de firma) en los bytes del archivo
//!    y en sus flujos de objetos (`/ObjStm`, inflados con `miniz_oxide`). Un nombre PDF nunca va cifrado fuera de un flujo, así que vale
//!    también con PDFs cifrados; si un flujo de objetos no se puede inflar (cifrado, otro filtro) o el archivo pasa de `MAX_SCAN`, todo
//!    queda como «quizá».
//! 2. **Confirmación con qpdf** (`confirm`), solo para los «quizá»: una llamada a `qpdf --json=2 --json-key=qpdf --json-key=acroform` (con
//!    la contraseña en un archivo de argumentos, nunca en la línea de comandos): el catálogo VIGENTE con `/OCProperties` y algún `/OCGs`, y
//!    algún campo de firma con valor.
use super::qpdf::ArgsFile;
use super::DocFeatures;
use serde_json::Value;
use std::path::Path;
use std::process::Command;
use zeroize::Zeroize;

/// Hasta este tamaño el archivo se lee entero para el filtro; por encima se confirma directamente con qpdf.
pub const MAX_SCAN: u64 = 64 << 20;
/// Tope de lo que se descomprime de un flujo de objetos (uno hostil podría inflarse sin fin).
const MAX_INFLATE: usize = 64 << 20;
const LAYERS: &[u8] = b"/OCProperties";
const SIGNATURE: &[u8] = b"/ByteRange";

/// Lo que el filtro barato no puede descartar: cada `true` es un «quizá» que decide qpdf.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Candidates {
    pub layers: bool,
    pub signature: bool,
}

impl Candidates {
    const ALL: Self = Self { layers: true, signature: true };
}

/// Completa lo que dio PDFium (`found`): capas siempre, y la firma si PDFium no la vio. Solo lanza qpdf si el filtro no lo descarta.
pub fn complete(qpdf: &Path, path: &Path, password: Option<&str>, found: DocFeatures) -> DocFeatures {
    let c = prefilter_file(path);
    let need_signature = c.signature && !found.signed;
    if !c.layers && !need_signature {
        return found;
    }
    let Some(json) = qpdf_json(qpdf, path, password) else { return found };
    DocFeatures { layers: c.layers && catalog_has_layers(&json), signed: found.signed || (need_signature && has_signature(&json)), ..found }
}

/// El filtro sobre el archivo: todo «quizá» si es muy grande o no se puede leer (que decida qpdf).
pub fn prefilter_file(path: &Path) -> Candidates {
    let too_big = !std::fs::metadata(path).is_ok_and(|m| m.len() <= MAX_SCAN);
    match std::fs::read(path) {
        Ok(bytes) if !too_big => prefilter(&bytes),
        _ => Candidates::ALL,
    }
}

/// El filtro sobre los bytes del PDF.
pub fn prefilter(bytes: &[u8]) -> Candidates {
    let mut c = Candidates { layers: contains(bytes, LAYERS), signature: contains(bytes, SIGNATURE) };
    for at in positions(bytes, b"/ObjStm") {
        let Some(data) = object_stream(bytes, at) else { return Candidates::ALL };
        c.layers |= contains(&data, LAYERS);
        c.signature |= contains(&data, SIGNATURE);
    }
    c
}

/// Datos descomprimidos del flujo cuyo diccionario contiene `/ObjStm` en `at`; `None` si no se pueden leer (cifrado, otro filtro).
fn object_stream(bytes: &[u8], at: usize) -> Option<Vec<u8>> {
    let rest = bytes.get(at..)?;
    let keyword = find(rest, b"stream")?;
    let mut start = at + keyword + b"stream".len();
    if bytes.get(start) == Some(&b'\r') {
        start += 1;
    }
    if bytes.get(start) == Some(&b'\n') {
        start += 1;
    }
    // El inflado se detiene al final del flujo zlib: lo que sigue (`endstream`, otros objetos) no estorba.
    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(bytes.get(start..)?, MAX_INFLATE).ok()
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    find(hay, needle).is_some()
}

fn positions<'a>(hay: &'a [u8], needle: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    hay.windows(needle.len()).enumerate().filter(move |(_, w)| *w == needle).map(|(i, _)| i)
}

/// Objetos y campos del PDF según qpdf. `None` si qpdf no lo puede leer: el análisis ya clasificó el documento con PDFium y un aviso
/// sin pruebas confundiría más que ayudaría.
pub fn qpdf_json(qpdf: &Path, path: &Path, password: Option<&str>) -> Option<Value> {
    let mut args = vec!["--json=2".to_owned(), "--json-key=qpdf".to_owned(), "--json-key=acroform".to_owned()];
    if let Some(p) = password {
        args.push(format!("--password={p}"));
    }
    args.push(path.to_string_lossy().into_owned());
    let file = ArgsFile::create(&args);
    args.iter_mut().for_each(Zeroize::zeroize);
    let file = file.ok()?;
    let mut cmd = Command::new(qpdf);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.args(file.command_line()).output().ok()?;
    matches!(out.status.code(), Some(0 | 3)).then(|| serde_json::from_slice(&out.stdout).ok()).flatten()
}

/// El catálogo al que apunta el tráiler tiene `/OCProperties` con algún grupo en `/OCGs`.
pub fn catalog_has_layers(json: &Value) -> bool {
    let objs = &json["qpdf"][1];
    let catalog = deref(objs, &objs["trailer"]["value"]["/Root"]);
    let props = deref(objs, &catalog["/OCProperties"]);
    deref(objs, &props["/OCGs"]).as_array().is_some_and(|a| !a.is_empty())
}

/// Algún campo de firma (también heredado de un padre: qpdf resuelve `fieldtype`) tiene valor. Uno vacío no es una firma.
pub fn has_signature(json: &Value) -> bool {
    json["acroform"]["fields"].as_array().is_some_and(|f| f.iter().any(|f| f["fieldtype"] == "/Sig" && !f["value"].is_null()))
}

/// Sigue una referencia `"N G R"` hasta su valor; cualquier otra cosa se devuelve tal cual.
fn deref<'a>(objs: &'a Value, v: &'a Value) -> &'a Value {
    match v.as_str().filter(|r| r.ends_with(" R")) {
        Some(r) => &objs[format!("obj:{r}")]["value"],
        None => v,
    }
}

#[cfg(test)]
#[path = "features_tests.rs"]
mod tests;
