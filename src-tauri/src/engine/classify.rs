//! Clasificador de errores de las herramientas externas (qpdf, PDFium) y del sistema operativo.
//!
//! Un fallo de una herramienta llega como texto en inglés (stderr de qpdf) o como un código numérico (PDFium:
//! `FPDF_GetLastError`; Windows: `raw_os_error`). Aquí se reconoce lo conocido y se produce un mensaje con **código estable**
//! (`engine.tool.<id>`, que la interfaz y los reportes traducen) más el texto original en el parámetro `raw`, que se conserva
//! como detalle técnico (la interfaz lo muestra plegado). Si nada coincide, el llamador conserva su comportamiento anterior
//! (el texto crudo tal cual).
//!
//! Reglas de oro:
//! - qpdf solo se reconoce por su texto (no tiene códigos de error finos): una tabla de patrones comprobada contra qpdf 12.
//! - PDFium se reconoce por el código de `FPDF_GetLastError`, nunca por texto.
//! - Los errores de Windows se clasifican SIEMPRE por `raw_os_error`, nunca por el texto del sistema (que sale en el idioma
//!   de Windows y cambia de una versión a otra).
use super::{Detail, EngineError};
use crate::i18n::Msg;
use std::io;
use std::path::Path;

/// Prefijo de los códigos de este módulo en el catálogo (`engine.tool.<id>`).
pub const PREFIX: &str = "engine.tool.";
/// Parámetro del mensaje con el texto original de la herramienta (detalle técnico).
pub const RAW: &str = "raw";
/// Tope del texto original que viaja en el mensaje (stderr de qpdf con muchas advertencias).
const RAW_MAX: usize = 4000;

/// Qué clase de fallo es: del documento (`Corrupt`) o de lectura/escritura (`Io`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Corrupt,
    Io,
}

/// Una regla: si el texto (en minúsculas) contiene alguno de los fragmentos, es este caso. Gana la primera que coincida.
struct Rule {
    id: &'static str,
    kind: Kind,
    any: &'static [&'static str],
}

/// Tabla de patrones de qpdf (comprobados ejecutando qpdf 12.4 sobre PDFs sintéticos; ver `tests/errores_herramientas.rs`).
/// El orden importa: lo más específico primero (una contraseña mala o un disco lleno mandan sobre «archivo dañado»).
const QPDF_RULES: &[Rule] = &[
    Rule { id: "password", kind: Kind::Corrupt, any: &["invalid password"] },
    Rule { id: "unsupportedEncryption", kind: Kind::Corrupt, any: &["unsupported encryption", "unknown security handler"] },
    Rule { id: "noSpace", kind: Kind::Io, any: &["no space left on device", "not enough space on the disk", "there is not enough space"] },
    Rule { id: "readOnly", kind: Kind::Io, any: &["read-only file system"] },
    Rule { id: "accessDenied", kind: Kind::Io, any: &["permission denied", "access is denied"] },
    Rule { id: "nameTooLong", kind: Kind::Io, any: &["file name too long", "filename too long"] },
    Rule { id: "badName", kind: Kind::Io, any: &["invalid argument"] },
    Rule { id: "notFound", kind: Kind::Io, any: &["no such file or directory", "the system cannot find the file", "the system cannot find the path"] },
    Rule { id: "tooManyOpen", kind: Kind::Io, any: &["too many open files"] },
    Rule { id: "ioDevice", kind: Kind::Io, any: &["input/output error"] },
    Rule { id: "notPdf", kind: Kind::Corrupt, any: &["can't find pdf header"] },
    Rule { id: "noRoot", kind: Kind::Corrupt, any: &["unable to find /root dictionary"] },
    Rule { id: "noPageTree", kind: Kind::Corrupt, any: &["unable to find page tree", "file does not contain any pages", "root of pages tree"] },
    Rule { id: "pageRange", kind: Kind::Corrupt, any: &["numeric range"] },
    Rule { id: "truncated", kind: Kind::Corrupt, any: &["unexpected eof"] },
    Rule { id: "unrecoverable", kind: Kind::Corrupt, any: &["unable to find trailer dictionary"] },
    Rule { id: "streamData", kind: Kind::Corrupt, any: &["error decoding stream data", "stream inflate", "errors while decoding content stream"] },
    Rule { id: "badObject", kind: Kind::Corrupt, any: &["after regenerating cross reference table"] },
    Rule { id: "damaged", kind: Kind::Corrupt, any: &["file is damaged", "attempting to reconstruct", "can't find startxref", "xref"] },
];

/// Recorta el texto original a un tamaño razonable (en un límite de carácter).
fn clip(raw: &str) -> String {
    let t = raw.trim();
    if t.len() <= RAW_MAX {
        return t.to_owned();
    }
    let mut end = RAW_MAX;
    while !t.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &t[..end])
}

/// El mensaje con código `engine.tool.<id>` y el texto original como detalle técnico.
pub fn tool_msg(id: &str, raw: &str) -> Msg {
    Msg::new(&format!("{PREFIX}{id}")).with(RAW, clip(raw))
}

/// El texto original de la herramienta que acompaña a un mensaje clasificado (`None` si el mensaje no lo lleva).
pub fn technical_detail(m: &Msg) -> Option<&str> {
    m.params.get(RAW).map(String::as_str).filter(|t| !t.trim().is_empty())
}

/// Caso conocido de qpdf para este texto de error, si lo hay.
pub fn qpdf_case(raw: &str) -> Option<(Kind, &'static str)> {
    let lower = raw.to_lowercase();
    QPDF_RULES.iter().find(|r| r.any.iter().any(|p| lower.contains(p))).map(|r| (r.kind, r.id))
}

/// El error del motor para un fallo conocido de qpdf (con su texto original como detalle técnico), o `None` si no se reconoce.
pub fn qpdf_error(raw: &str) -> Option<EngineError> {
    qpdf_case(raw).map(|(kind, id)| classified(kind, tool_msg(id, raw)))
}

fn classified(kind: Kind, msg: Msg) -> EngineError {
    match kind {
        Kind::Corrupt => EngineError::Corrupt(Detail::Coded(msg)),
        Kind::Io => EngineError::Io(Detail::Coded(msg)),
    }
}

/// Caso de un código de error de Windows (`GetLastError`): un identificador del catálogo y su clase. Por número, nunca por texto.
pub fn os_case(code: i32) -> Option<(Kind, &'static str)> {
    let id = match code {
        2 | 3 => "notFound",                       // ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND
        5 => "accessDenied",                       // ERROR_ACCESS_DENIED
        19 => "readOnly",                          // ERROR_WRITE_PROTECT
        21 => "notReady",                          // ERROR_NOT_READY
        32 | 33 => return Some((Kind::Io, "locked")), // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION (código propio: engine.detail.locked)
        39 | 112 => "noSpace",                     // ERROR_HANDLE_DISK_FULL, ERROR_DISK_FULL
        53 | 67 => "networkPath",                  // ERROR_BAD_NETPATH, ERROR_BAD_NET_NAME
        123 | 161 | 267 => "badName",              // ERROR_INVALID_NAME, ERROR_BAD_PATHNAME, ERROR_DIRECTORY
        206 => "nameTooLong",                      // ERROR_FILENAME_EXCED_RANGE
        1117 => "ioDevice",                        // ERROR_IO_DEVICE
        _ => return None,
    };
    Some((Kind::Io, id))
}

/// El mensaje para un error de E/S del sistema, clasificado por `raw_os_error` (solo en Windows, donde los números son
/// `GetLastError`). El texto del sistema viaja como detalle técnico. `None` si el código no se conoce.
pub fn os_msg(e: &io::Error) -> Option<Msg> {
    if !cfg!(windows) {
        return None;
    }
    let (_, id) = os_case(e.raw_os_error()?)?;
    let raw = e.to_string();
    Some(if id == "locked" { Msg::new("engine.detail.locked").with(RAW, clip(&raw)) } else { tool_msg(id, &raw) })
}

/// El mensaje de un error de E/S: clasificado si su código se conoce y, si no, el texto del sistema tal cual (como antes).
pub fn io_msg(e: &io::Error) -> Msg {
    os_msg(e).unwrap_or_else(|| Msg::raw(e.to_string()))
}

/// El error del motor para un fallo de E/S del sistema. Si el código se conoce, el mensaje es la causa traducida; si no, se
/// conserva el diagnóstico propio `ctx` (`engine.detail.<ctx>`) con el texto del sistema en `{{detail}}`, como antes.
pub fn io_error(ctx: &str, e: &io::Error) -> EngineError {
    match os_msg(e) {
        Some(m) => EngineError::Io(Detail::Coded(m)),
        None => EngineError::Io(Detail::new(ctx).with("detail", e)),
    }
}

/// Códigos de `FPDF_GetLastError` (fpdfview.h): 0 éxito, 1 desconocido, 2 archivo, 3 formato, 4 contraseña, 5 seguridad, 6 página.
pub fn pdfium_code_name(code: u32) -> &'static str {
    match code {
        1 => "FPDF_ERR_UNKNOWN",
        2 => "FPDF_ERR_FILE",
        3 => "FPDF_ERR_FORMAT",
        4 => "FPDF_ERR_PASSWORD",
        5 => "FPDF_ERR_SECURITY",
        6 => "FPDF_ERR_PAGE",
        _ => "FPDF_ERR",
    }
}

/// Texto original de un error de PDFium por su código, como detalle técnico.
pub fn pdfium_raw(code: u32) -> String {
    format!("FPDF_GetLastError = {code} ({})", pdfium_code_name(code))
}

/// Caso conocido de PDFium por el código de `FPDF_GetLastError` (la contraseña no entra: es `EngineError::WrongPassword`).
pub fn pdfium_case(code: u32) -> Option<(Kind, &'static str)> {
    match code {
        1 => Some((Kind::Corrupt, "pdfiumUnknown")),
        2 => Some((Kind::Io, "pdfiumFile")),
        3 => Some((Kind::Corrupt, "pdfiumFormat")),
        5 => Some((Kind::Corrupt, "pdfiumSecurity")),
        6 => Some((Kind::Corrupt, "pdfiumPage")),
        _ => None,
    }
}

/// El error del motor para un código de PDFium, con `FPDF_GetLastError = n` como detalle técnico.
pub fn pdfium_error(code: u32) -> Option<EngineError> {
    pdfium_case(code).map(|(kind, id)| classified(kind, tool_msg(id, &pdfium_raw(code))))
}

/// Parámetro del mensaje con el nombre base del PDF de entrada al que se refiere el error (visible sin abrir el detalle técnico).
pub const FILE: &str = "file";

/// Normaliza una ruta para compararla con el texto de una herramienta: sin `\?\`, con `/` y sin mayúsculas (Windows no las distingue).
fn norm(s: &str) -> String {
    s.replace('\\', "/").to_lowercase().replace("//?/", "")
}

/// Qué entrada de `paths` nombra el texto `raw`: la que aparece antes (y, a igualdad, la de ruta más larga). Se compara con las
/// rutas reales de las entradas, no con una expresión regular de rutas. Devuelve su posición en `paths`.
pub fn input_named_in(raw: &str, paths: &[&Path]) -> Option<usize> {
    let haystack = norm(raw);
    paths
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let needle = norm(&p.to_string_lossy());
            (!needle.is_empty()).then(|| haystack.find(&needle).map(|at| (at, std::cmp::Reverse(needle.len()), i))).flatten()
        })
        .min()
        .map(|(_, _, i)| i)
}

/// Añade al mensaje de un error clasificado o propio el nombre base del PDF (`file`). Un error sin mensaje con código (texto
/// crudo de la herramienta, que ya trae la ruta) queda igual.
#[must_use]
pub fn with_file(err: EngineError, name: &str) -> EngineError {
    match err {
        EngineError::Corrupt(Detail::Coded(m)) => EngineError::Corrupt(Detail::Coded(m.with(FILE, name))),
        EngineError::Io(Detail::Coded(m)) => EngineError::Io(Detail::Coded(m.with(FILE, name))),
        EngineError::Timeout(Detail::Coded(m)) => EngineError::Timeout(Detail::Coded(m.with(FILE, name))),
        other => other,
    }
}

/// El error de un lote con el nombre del PDF de entrada que `raw` menciona, si alguna entrada coincide.
#[must_use]
pub fn name_the_input(err: EngineError, raw: &str, paths: &[&Path]) -> EngineError {
    match input_named_in(raw, paths).and_then(|i| paths[i].file_name()) {
        Some(name) => with_file(err, &name.to_string_lossy()),
        None => err,
    }
}

#[cfg(test)]
#[path = "classify_tests.rs"]
mod tests;
