//! Qué hacer con los originales tras una unión (spec §5.5): dejarlos, copiarlos o moverlos.
//!
//! Reglas de seguridad (innegociables):
//! - Solo se actúa sobre los documentos de lotes SELLADOS con éxito, y solo cuando la corrida terminó entera
//!   (quien llama no invoca esto si se canceló o hubo un error interno).
//! - Un original nunca se borra sin que su copia exista, tenga el mismo tamaño y el MISMO contenido (byte a byte).
//! - Nunca se pisa un archivo existente: el destino recibe un sufijo « (2)», « (3)»…
//! - Un archivo que cambió desde el análisis (o mientras se copiaba) no se toca.
//! - Un fallo en un documento se informa en su resultado y no detiene a los demás.
use crate::i18n::{Locale, Msg};
use crate::merge::{changed_since_analysis, LotResult, LotStatus, MergeRequest, OriginalOutcome, OriginalsMode};
use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Carpeta de «procesados»: la elegida o, por defecto, `Procesados` dentro del destino (spec D4).
pub fn originals_dir(req: &MergeRequest) -> PathBuf {
    if req.originals_dir.trim().is_empty() {
        req.dest.join("Procesados")
    } else {
        PathBuf::from(req.originals_dir.trim())
    }
}

/// Desde este largo Windows rechaza la ruta (MAX_PATH = 260, con margen para el sufijo): se usa el prefijo `\?\`.
const LONG_PATH_FROM: usize = 240;

/// Ruta apta para operar con el sistema de archivos aunque pase de 260 caracteres.
pub fn long(p: &Path) -> PathBuf {
    let text = p.as_os_str().to_string_lossy();
    if cfg!(windows) && p.is_absolute() && text.len() >= LONG_PATH_FROM && !text.starts_with(r"\\") {
        PathBuf::from(format!("\\\\?\\{}", text.replace('/', "\\")))
    } else {
        p.to_path_buf()
    }
}

fn mtime_secs(meta: &fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64)
}

/// ¿Tienen los dos archivos exactamente el mismo contenido? Lectura en bloques, sin cargarlos enteros.
pub fn files_equal(a: &Path, b: &Path) -> io::Result<bool> {
    // Un archivo abierto por otro programa se reintenta 3 veces (P5): dar por distinto un original bloqueado un instante sería un falso «no coincide».
    let (mut fa, mut fb) = (crate::retry::open_read(a, None, None)?, crate::retry::open_read(b, None, None)?);
    if fa.metadata()?.len() != fb.metadata()?.len() {
        return Ok(false);
    }
    let (mut ba, mut bb) = (vec![0u8; 1 << 16], vec![0u8; 1 << 16]);
    loop {
        let n = fa.read(&mut ba)?;
        if n == 0 {
            return Ok(fb.read(&mut bb)? == 0);
        }
        fb.read_exact(&mut bb[..n])?;
        if ba[..n] != bb[..n] {
            return Ok(false);
        }
    }
}

/// Crea (sin pisar nunca) `dir/nombre` o `dir/nombre (2).ext`… y devuelve el archivo abierto con su ruta.
pub(crate) fn create_unique(dir: &Path, name: &str) -> io::Result<(fs::File, PathBuf)> {
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for i in 1.. {
        let candidate = if i == 1 { dir.join(name) } else { dir.join(format!("{stem} ({i}){ext}")) };
        match fs::OpenOptions::new().write(true).create_new(true).open(long(&candidate)) {
            Ok(f) => return Ok((f, candidate)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    unreachable!("rango infinito")
}

fn fail(msg: Msg, l: Locale) -> OriginalOutcome {
    OriginalOutcome { target: None, error: Some(msg.render(l)), error_msg: Some(msg) }
}

/// Copia un original a `dir` (y lo retira del origen si `remove`), con todas las comprobaciones.
fn process_one(input: &crate::engine::MergeInput, dir: &Path, remove: bool, l: Locale) -> OriginalOutcome {
    let fail = |m: Msg| fail(m, l);
    let name = input.path.file_name().map_or_else(|| input.path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let src = long(&input.path);
    // 1) Lo que se ve ahora debe ser lo que vio el análisis; si no, no se toca.
    let probe = crate::engine::MergeInput { path: src.clone(), ..input.clone() };
    if changed_since_analysis(&probe).is_some() {
        return fail(Msg::new("engine.originals.changed").with("name", &name));
    }
    let Ok(before) = fs::metadata(&src) else {
        return fail(Msg::new("engine.originals.gone").with("name", &name));
    };
    if let Err(e) = fs::create_dir_all(long(dir)) {
        return fail(Msg::new("engine.originals.createDir").with("detail", e));
    }
    // 2) Copia sin pisar nada; si algo falla se retira SOLO la copia que acabamos de crear.
    let (mut out, target) = match create_unique(dir, &name) {
        Ok(v) => v,
        Err(e) => return fail(Msg::new("engine.originals.createCopy").with("name", &name).with("detail", e)),
    };
    let discard = |target: &Path, msg: Msg| {
        let _ = fs::remove_file(long(target));
        fail(msg)
    };
    let copied = crate::retry::open_read(&src, None, None).and_then(|mut f| io::copy(&mut f, &mut out)).and_then(|_| out.flush()).and_then(|()| out.sync_all());
    if let Err(e) = copied {
        drop(out);
        return discard(&target, Msg::new("engine.originals.copyFailed").with("name", &name).with("detail", e));
    }
    // La copia conserva la fecha de modificación del original.
    if let Ok(t) = before.modified() {
        let _ = out.set_modified(t);
    }
    drop(out);
    // 3) Verificación: mismo tamaño y mismo contenido.
    match files_equal(&src, &long(&target)) {
        Ok(true) => {}
        Ok(false) => return discard(&target, Msg::new("engine.originals.mismatch").with("name", &name)),
        Err(e) => return discard(&target, Msg::new("engine.originals.verifyFailed").with("name", &name).with("detail", e)),
    }
    // 4) El original no pudo cambiar mientras se copiaba.
    match fs::metadata(&src) {
        Ok(after) if after.len() == before.len() && mtime_secs(&after) == mtime_secs(&before) => {}
        _ => return discard(&target, Msg::new("engine.originals.changedWhileCopying").with("name", &name)),
    }
    let target_text = target.to_string_lossy().into_owned();
    if remove {
        // Un enlace nunca se mueve ni se borra (P9): se copió su contenido y el enlace se queda donde estaba.
        if fs::symlink_metadata(&src).is_ok_and(|m| m.file_type().is_symlink()) {
            let msg = Msg::new("engine.originals.isLink").with("name", &name);
            return OriginalOutcome { target: Some(target_text), error: Some(msg.render(l)), error_msg: Some(msg) };
        }
        if let Err(e) = fs::remove_file(&src) {
            // La copia verificada queda; el original sigue donde estaba: no se pierde nada.
            let msg = Msg::new("engine.originals.removeFailed").with("name", &name).with("detail", e);
            return OriginalOutcome { target: Some(target_text), error: Some(msg.render(l)), error_msg: Some(msg) };
        }
    }
    OriginalOutcome { target: Some(target_text), error: None, error_msg: None }
}

/// Verifica que el PDF sellado siga en disco con el peso con que se selló antes de tocar sus originales.
fn sealed_output_is_intact(r: &LotResult) -> bool {
    r.output.as_deref().is_some_and(|p| fs::metadata(long(Path::new(p))).is_ok_and(|m| m.is_file() && m.len() == r.bytes && m.len() > 0))
}

/// Aplica la opción de originales a los lotes sellados y anota el resultado en cada documento.
/// Devuelve la carpeta usada, o `None` si no había nada que hacer (dejar, o ningún lote sellado).
pub fn apply_originals(req: &MergeRequest, results: &mut [LotResult]) -> Option<PathBuf> {
    apply_originals_with(req, results, &mut || {})
}

/// Como `apply_originals`; `between` se llama antes de tratar cada documento (la corrida lo usa para respetar la pausa).
pub fn apply_originals_with(req: &MergeRequest, results: &mut [LotResult], between: &mut dyn FnMut()) -> Option<PathBuf> {
    if req.originals == OriginalsMode::Keep || !results.iter().any(|r| r.status == LotStatus::Sealed) {
        return None;
    }
    let dir = originals_dir(req);
    let remove = req.originals == OriginalsMode::Move;
    let l = Locale::parse(&req.extras.locale);
    // Un documento dividido en piezas (spec B) solo se copia o mueve cuando TODAS sus piezas quedaron en lotes sellados y verificados,
    // y se hace UNA vez (no una por pieza). Por eso se cuenta, por ruta, cuántas piezas pidió la corrida y cuántas se sellaron.
    let mut expected: HashMap<String, usize> = HashMap::new();
    for i in req.lots.iter().flat_map(|j| j.inputs.iter()) {
        *expected.entry(i.path.to_string_lossy().into_owned()).or_default() += 1;
    }
    let intact: Vec<bool> = results.iter().map(|r| r.status == LotStatus::Sealed && sealed_output_is_intact(r)).collect();
    // (piezas selladas, todas con su PDF intacto)
    let mut sealed: HashMap<String, (usize, bool)> = HashMap::new();
    for (r, ok) in results.iter().zip(&intact).filter(|(r, _)| r.status == LotStatus::Sealed) {
        for d in &r.docs {
            let e = sealed.entry(d.path.clone()).or_insert((0, true));
            e.0 += 1;
            e.1 &= *ok;
        }
    }
    let mut done: HashMap<String, OriginalOutcome> = HashMap::new();
    for (r, r_intact) in results.iter_mut().zip(intact).filter(|(r, _)| r.status == LotStatus::Sealed) {
        let Some(job) = req.lots.iter().find(|l| l.n == r.n) else { continue };
        // Por ruta, no por posición: un documento excluido del lote (cambió o desapareció) no figura en `r.docs`.
        for doc in r.docs.iter_mut() {
            let Some(input) = job.inputs.iter().find(|i| i.path.to_string_lossy() == doc.path.as_str()) else { continue };
            between();
            let (count, all_intact) = sealed.get(&doc.path).copied().unwrap_or((0, true));
            doc.original = Some(if !r_intact {
                fail(Msg::new("engine.originals.notVerified"), l)
            } else if count < expected.get(&doc.path).copied().unwrap_or(1) {
                fail(Msg::new("engine.originals.missingPieces"), l)
            } else if !all_intact {
                fail(Msg::new("engine.originals.notVerified"), l)
            } else {
                done.entry(doc.path.clone()).or_insert_with(|| process_one(input, &dir, remove, l)).clone()
            });
        }
    }
    Some(dir)
}

#[cfg(test)]
#[path = "originals_tests.rs"]
mod tests;
