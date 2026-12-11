//! Reportes automáticos de una unión (spec §8): `Reporte_…csv`, `Pendientes_…csv` y, si se pide, `Resumen_…csv`.
//!
//! Se generan aquí, en el motor, para que existan aunque la interfaz se cierre justo al terminar. Un fallo al
//! escribirlos nunca hace fallar la unión: se devuelve como aviso en `Reports::errors`.
//! Los CSV nunca llevan contraseñas (este módulo ni siquiera las recibe) y solo `Pendientes_` lleva rutas de
//! los pendientes: en `Reporte_` un pendiente aparece solo con su nombre y motivo.
use crate::merge::{Conflict, Layout, LotDoc, LotResult, LotStatus, MergeRequest, OriginalsMode};
use crate::models::DocStatus;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Opciones de la corrida que no son del motor de unión: qué reportar y con qué datos.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Extras {
    /// «Verificar duplicados» activo: el reporte lleva la columna `sha256`.
    #[serde(default)]
    pub hashes: bool,
    /// Escribir también `Resumen_…csv`.
    #[serde(default)]
    pub summary: bool,
    /// Añadir el nombre del lote y la fecha como metadatos del PDF unido (spec §5.7).
    #[serde(default)]
    pub metadata: bool,
    /// Anteponer a cada lote una hoja índice con sus documentos (spec §5.7).
    #[serde(default)]
    pub index_sheet: bool,
    /// Pendientes que quedaron fuera del plan (sin contraseñas).
    #[serde(default)]
    pub left_out: Vec<LeftOut>,
    /// Lotes cuyo único documento «excede el límite».
    #[serde(default)]
    pub exceeds: Vec<u32>,
    /// Reglas de armado de lotes (el motor de unión solo conoce las de salida).
    #[serde(default)]
    pub rules: Rules,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftOut {
    pub path: String,
    pub name: String,
    pub status: DocStatus,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub max_pages: Option<u32>,
    pub max_bytes: Option<u64>,
    pub slack_percent: u32,
    /// Clave del orden (`natural`, `name`…); vacío = natural.
    pub order: String,
    pub descending: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReportKind {
    Report,
    Pending,
    Summary,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportFile {
    pub kind: ReportKind,
    pub path: String,
}

/// Lo que se escribió (o no) al terminar la unión.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reports {
    pub dir: String,
    pub files: Vec<ReportFile>,
    /// Avisos de lo que no se pudo escribir; la unión no falla por esto.
    pub errors: Vec<String>,
}

pub const REPORT_HEADER: [&str; 14] = [
    "lote", "archivo_salida", "orden_en_lote", "orden_original", "documento", "ruta_original", "paginas",
    "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "sha256", "estado", "nota", "destino_original",
];
pub const PENDING_HEADER: [&str; 4] = ["documento", "ruta", "causa", "detalle"];

/// Excel evalúa como fórmula una celda que empieza por = + - @ (o tab/CR), aunque vaya entre comillas:
/// los nombres y mensajes vienen de fuera, así que se les antepone una comilla simple (igual que `toCsv` en la interfaz).
fn neutralize(c: &str) -> String {
    if c.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{c}")
    } else {
        c.to_owned()
    }
}

/// CSV con `;` como separador (el que espera Excel en español), todas las celdas entre comillas y `\r\n` entre filas.
/// Sin BOM: lo añade quien escribe el archivo.
pub fn to_csv(rows: &[Vec<String>]) -> String {
    rows.iter()
        .map(|r| r.iter().map(|c| format!("\"{}\"", neutralize(c).replace('"', "\"\""))).collect::<Vec<_>>().join(";"))
        .collect::<Vec<_>>()
        .join("\r\n")
}

fn strings<const N: usize>(a: [&str; N]) -> Vec<String> {
    a.iter().map(ToString::to_string).collect()
}

fn status_label(s: LotStatus) -> &'static str {
    match s {
        LotStatus::Sealed => "Sellado",
        LotStatus::Skipped => "Omitido",
        LotStatus::Failed => "Falló",
    }
}

/// Motivo corto por el que un pendiente quedó fuera (el mismo texto que muestra la interfaz).
fn reason(s: DocStatus) -> &'static str {
    match s {
        DocStatus::Ok => "Pendiente",
        DocStatus::NeedsPassword | DocStatus::WrongPassword => "Protegido",
        DocStatus::Corrupt => "Dañado",
        DocStatus::Unreadable => "No se pudo abrir",
        DocStatus::ZeroPages => "Sin páginas",
        DocStatus::CloudOnly => "Solo en la nube",
    }
}

/// Causa y detalle de un pendiente para `Pendientes_…csv` (spec §8.4).
fn cause(s: DocStatus) -> (&'static str, &'static str) {
    match s {
        DocStatus::Ok => ("Pendiente", "El documento no entró en ningún lote."),
        DocStatus::NeedsPassword => ("Necesita contraseña", "Está protegido con contraseña de apertura y no se indicó: no se unió."),
        DocStatus::WrongPassword => ("Contraseña incorrecta", "La contraseña indicada no abre el documento: no se unió."),
        DocStatus::Corrupt => ("Dañado", "El PDF está dañado o incompleto: no se unió."),
        DocStatus::Unreadable => ("No se pudo abrir", "El archivo no se pudo leer (en uso, sin permiso o inaccesible): no se unió."),
        DocStatus::ZeroPages => ("0 páginas", "El PDF no tiene páginas: no se unió."),
        DocStatus::CloudOnly => ("Solo en la nube", "El archivo está solo en la nube (OneDrive) y no se descargó: no se unió. Descárgalo con «Mantener siempre en este dispositivo» y vuelve a añadirlo."),
    }
}

/// Nota de una fila: «excede el límite», el motivo del lote, su aviso y lo que pasó con el original, separados por « · ».
fn note_of(r: &LotResult, d: &LotDoc) -> String {
    let original = d.original.as_ref().and_then(|o| o.error.as_ref()).map(|e| format!("Original no movido: {e}"));
    let index = (r.index_pages > 0).then(|| format!("lleva hoja índice (páginas 1-{})", r.index_pages));
    let parts = [r.exceeds.then(|| "excede el límite".to_owned()), index, r.error.clone(), r.warning.clone(), original];
    parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

/// Filas del reporte principal (spec §8.2): cabecera, una por documento de cada lote y, al final, una por cada
/// pendiente (solo nombre y motivo: nunca ruta ni contraseña).
pub fn report_rows(results: &[LotResult], left_out: &[LeftOut]) -> Vec<Vec<String>> {
    let mut rows = vec![strings(REPORT_HEADER)];
    let mut order = 0u32;
    for r in results {
        for (i, d) in r.docs.iter().enumerate() {
            order += 1;
            rows.push(vec![
                r.n.to_string(),
                r.file.clone().unwrap_or_default(),
                (i + 1).to_string(),
                order.to_string(),
                d.name.clone(),
                d.path.clone(),
                d.pages.to_string(),
                d.start_page.to_string(),
                d.end_page.to_string(),
                d.size.map(|s| s.to_string()).unwrap_or_default(),
                d.sha256.clone().unwrap_or_default(),
                status_label(r.status).to_owned(),
                note_of(r, d),
                d.original.as_ref().and_then(|o| o.target.clone()).unwrap_or_default(),
            ]);
        }
    }
    for l in left_out {
        let mut row = vec![String::new(); REPORT_HEADER.len()];
        row[4] = l.name.clone();
        row[11] = "Pendiente".into();
        row[12] = format!("{}: no se unió", reason(l.status));
        rows.push(row);
    }
    rows
}

/// Filas de `Pendientes_…csv` (spec §8.4): `documento · ruta · causa · detalle`.
pub fn pending_rows(left_out: &[LeftOut]) -> Vec<Vec<String>> {
    let mut rows = vec![strings(PENDING_HEADER)];
    for l in left_out {
        let (c, detail) = cause(l.status);
        rows.push(vec![l.name.clone(), l.path.clone(), c.to_owned(), detail.to_owned()]);
    }
    rows
}

fn yes_no(b: bool) -> String {
    if b { "sí" } else { "no" }.to_owned()
}

fn limit_or_none(v: Option<String>) -> String {
    v.unwrap_or_else(|| "sin límite".into())
}

fn order_label(key: &str) -> &'static str {
    match key {
        "name" => "Alfabético",
        "modified" => "Fecha de modificación",
        "created" => "Fecha de creación",
        "size" => "Tamaño",
        "pages" => "Páginas",
        _ => "Natural",
    }
}

/// Filas de `Resumen_…csv` (spec §8.2): `campo · valor` con los totales, el tiempo, las reglas y la versión de la app.
pub fn summary_rows(req: &MergeRequest, results: &[LotResult], elapsed: Duration, now: &chrono::DateTime<chrono::Local>) -> Vec<Vec<String>> {
    let count = |s: LotStatus| results.iter().filter(|r| r.status == s).count();
    let sealed = || results.iter().filter(|r| r.status == LotStatus::Sealed);
    let docs: usize = sealed().map(|r| r.docs.len()).sum();
    let pages: u32 = sealed().map(|r| r.pages).sum();
    let rules = &req.extras.rules;
    let mb = |b: u64| format!("{}", b as f64 / 1_048_576.0).replace('.', ",");
    let originals = match req.originals {
        OriginalsMode::Keep => "Dejarlos donde están",
        OriginalsMode::Copy => "Copiarlos a una carpeta",
        OriginalsMode::Move => "Moverlos a una carpeta",
    };
    let originals_dir = if req.originals == OriginalsMode::Keep { String::new() } else { crate::originals::originals_dir(req).to_string_lossy().into_owned() };
    let kv = |k: &str, v: String| vec![k.to_owned(), v];
    vec![
        strings(["campo", "valor"]),
        kv("version_app", env!("CARGO_PKG_VERSION").to_owned()),
        kv("fecha", now.format("%Y-%m-%d").to_string()),
        kv("hora", now.format("%H:%M").to_string()),
        kv("tiempo_segundos", format!("{:.1}", elapsed.as_secs_f64()).replace('.', ",")),
        kv("lotes_sellados", count(LotStatus::Sealed).to_string()),
        kv("lotes_omitidos", count(LotStatus::Skipped).to_string()),
        kv("lotes_fallidos", count(LotStatus::Failed).to_string()),
        kv("documentos_unidos", docs.to_string()),
        kv("paginas_unidas", pages.to_string()),
        kv("pendientes_fuera", req.extras.left_out.len().to_string()),
        kv("limite_paginas", limit_or_none(rules.max_pages.map(|p| p.to_string()))),
        kv("limite_peso_mb", limit_or_none(rules.max_bytes.map(mb))),
        kv("holgura_porcentaje", rules.slack_percent.to_string()),
        kv("orden", order_label(&rules.order).to_owned()),
        kv("orden_descendente", yes_no(rules.descending)),
        kv("salida", if req.layout == Layout::Subfolder { "Subcarpeta por lote" } else { "Todos en una carpeta" }.to_owned()),
        kv("plantilla", req.template.clone()),
        kv(
            "si_el_archivo_existe",
            match req.conflict {
                Conflict::Rename => "Renombrar con sufijo",
                Conflict::Skip => "Omitir",
                Conflict::Overwrite => "Sobrescribir",
            }
            .to_owned(),
        ),
        kv("originales", originals.to_owned()),
        kv("carpeta_originales", originals_dir),
        kv("marcadores", yes_no(req.bookmarks)),
        kv("metadatos_del_lote", yes_no(req.extras.metadata)),
        kv("hoja_indice", yes_no(req.extras.index_sheet)),
        kv("verificar_duplicados", yes_no(req.extras.hashes)),
    ]
}

/// Calcula el `sha256` de cada documento de los resultados. La caché de `dupes` evita releer lo que la
/// verificación de duplicados ya leyó; un archivo que ya no se puede leer queda sin huella.
pub fn attach_hashes(results: &mut [LotResult]) {
    for d in results.iter_mut().flat_map(|r| r.docs.iter_mut()) {
        d.sha256 = crate::dupes::sha256_hex(Path::new(&d.path)).ok();
    }
}

fn write_one(dir: &Path, name: &str, rows: &[Vec<String>]) -> Result<PathBuf, String> {
    let (mut file, path) = crate::originals::create_unique(dir, name).map_err(|e| format!("No se pudo crear {name}: {e}"))?;
    let write = file
        .write_all(format!("\u{FEFF}{}", to_csv(rows)).as_bytes())
        .and_then(|()| file.flush())
        .and_then(|()| file.sync_all());
    drop(file);
    if let Err(e) = write {
        let _ = fs::remove_file(crate::originals::long(&path));
        return Err(format!("No se pudo escribir {name}: {e}"));
    }
    Ok(path)
}

/// Escribe en el destino `Reporte_{fecha}_{hora}.csv`, `Pendientes_…` (si hubo pendientes) y `Resumen_…` (si se pidió),
/// sin pisar nunca un archivo existente. `None` si ningún lote se selló (no hay nada que trazar).
/// Un archivo que no se puede escribir se informa en `errors` y no impide escribir los demás.
pub fn write_reports(req: &MergeRequest, results: &[LotResult], elapsed: Duration, now: &chrono::DateTime<chrono::Local>) -> Option<Reports> {
    if !results.iter().any(|r| r.status == LotStatus::Sealed) {
        return None;
    }
    let stamp = now.format("%Y-%m-%d_%H-%M");
    let left_out = &req.extras.left_out;
    let mut plan = vec![(ReportKind::Report, format!("Reporte_{stamp}.csv"), report_rows(results, left_out))];
    if !left_out.is_empty() {
        plan.push((ReportKind::Pending, format!("Pendientes_{stamp}.csv"), pending_rows(left_out)));
    }
    if req.extras.summary {
        plan.push((ReportKind::Summary, format!("Resumen_{stamp}.csv"), summary_rows(req, results, elapsed, now)));
    }
    let mut out = Reports { dir: req.dest.to_string_lossy().into_owned(), ..Reports::default() };
    for (kind, name, rows) in plan {
        match write_one(&req.dest, &name, &rows) {
            Ok(path) => out.files.push(ReportFile { kind, path: path.to_string_lossy().into_owned() }),
            Err(e) => out.errors.push(e),
        }
    }
    Some(out)
}

#[cfg(test)]
#[path = "report_tests.rs"]
mod tests;
