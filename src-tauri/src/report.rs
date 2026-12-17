//! Reportes automáticos de una unión (spec §8): `Reporte_…csv`, `Pendientes_…csv` y, si se pide, `Resumen_…csv`.
//!
//! Se generan aquí, en el motor, para que existan aunque la interfaz se cierre justo al terminar. Un fallo al
//! escribirlos nunca hace fallar la unión: se devuelve como aviso en `Reports::errors`.
//! Los CSV nunca llevan contraseñas (este módulo ni siquiera las recibe) y solo `Pendientes_` lleva rutas de
//! los pendientes: en `Reporte_` un pendiente aparece solo con su nombre y motivo.
use crate::i18n::{Locale, Msg};
use crate::merge::{Conflict, Layout, LotDoc, LotResult, LotStatus, MergeRequest, OriginalsMode};
use crate::models::DocStatus;
use crate::verify::Verified;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Opciones de la corrida que no son del motor de unión: qué reportar y con qué datos.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Extras {
    /// Idioma de los textos que escribe el motor (reportes, hoja índice, avisos): `es` o `en`; cualquier otro vale `es`.
    #[serde(default = "crate::i18n::default_es")]
    pub locale: String,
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
    /// Esta corrida repite lotes fallidos de otra (P4): su identidad, el intento y el reloj original.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry: Option<RetryInfo>,
}

/// Máximo de reintentos manuales de una misma corrida (spec I §3.4).
pub const MAX_RETRY_ATTEMPTS: u32 = 5;

/// Identidad de un reintento de lotes fallidos: qué corrida repite, qué intento es y con qué reloj y total se nombró el plan original,
/// para que `{n}`, `{total}`, `{fecha}` y `{hora}` den el mismo nombre de archivo que habría tenido el lote.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetryInfo {
    /// `run_id` de la corrida original.
    pub of: String,
    /// 1.. (máximo `MAX_RETRY_ATTEMPTS`).
    pub attempt: u32,
    /// Lotes del plan original (0 = los de esta petición): `{total}` de la plantilla.
    #[serde(default)]
    pub total_lots: u32,
    /// Inicio de la corrida original (RFC 3339); vacío o ilegible = el reloj de ahora.
    #[serde(default)]
    pub stamp: String,
}

impl RetryInfo {
    /// El reloj de la corrida original, en hora local; `None` si no se puede leer.
    pub fn clock(&self) -> Option<chrono::DateTime<chrono::Local>> {
        chrono::DateTime::parse_from_rfc3339(&self.stamp).ok().map(|d| d.with_timezone(&chrono::Local))
    }
}

impl Default for Extras {
    fn default() -> Self {
        Self {
            locale: crate::i18n::default_es(),
            hashes: false,
            summary: false,
            metadata: false,
            index_sheet: false,
            left_out: Vec::new(),
            exceeds: Vec::new(),
            rules: Rules::default(),
            retry: None,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftOut {
    pub path: String,
    pub name: String,
    pub status: DocStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub max_pages: Option<u32>,
    pub max_bytes: Option<u64>,
    pub slack_percent: u32,
    /// Clave del orden (`natural`, `name`…); vacío = natural.
    pub order: String,
    pub descending: bool,
    /// «Re-cortar por peso real»: si el PDF unido pesa más que `max_bytes`, se divide el lote y se vuelve a unir.
    /// Sin `max_bytes` no hace nada. Una petición sin el campo lo trae activo.
    #[serde(default = "default_true")]
    pub recut_by_weight: bool,
    /// Optimizar relleno (spec A): documentos que se miran hacia adelante; 0 = apagado. Solo se reporta.
    #[serde(default)]
    pub fill_lookahead: u32,
    /// Modo dividir (spec B): los documentos que exceden se partieron en piezas. Solo se reporta.
    #[serde(default)]
    pub split_oversized: bool,
    /// Páginas en blanco (spec C): `mark` u `omit`; vacío = apagado. Solo se reporta.
    #[serde(default)]
    pub blank_action: String,
}

fn default_true() -> bool {
    true
}

impl Default for Rules {
    fn default() -> Self {
        Self { max_pages: None, max_bytes: None, slack_percent: 0, order: String::new(), descending: false, recut_by_weight: true, fill_lookahead: 0, split_oversized: false, blank_action: String::new() }
    }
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
/// Columna que se añade AL FINAL solo cuando algún documento dejó páginas fuera por estar en blanco (spec C): sin omisiones el
/// reporte es idéntico al de siempre y los lectores de las 14 columnas no notan nada.
pub const OMITTED_COLUMN: &str = "paginas_omitidas";
/// Columna que se añade AL FINAL (tras `paginas_omitidas`, si la hay) solo cuando se pidió una verificación más allá de la rápida (spec H):
/// `estandar` / `completa` / `parcial` / `fallo: …`. Con el nivel rápido (por defecto) el reporte es idéntico al de siempre.
pub const VERIFY_COLUMN: &str = "verificacion";
pub const PENDING_HEADER: [&str; 4] = ["documento", "ruta", "causa", "detalle"];

/// Texto del catálogo del motor en el idioma pedido.
fn tr(l: Locale, code: &str, params: &[(&str, String)]) -> String {
    let mut m = Msg::new(code);
    for (k, v) in params {
        m = m.with(k, v);
    }
    m.render(l)
}

/// Excel evalúa como fórmula una celda que empieza por = + - @ (o tab/CR), aunque vaya entre comillas:
/// los nombres y mensajes vienen de fuera, así que se les antepone una comilla simple (igual que `toCsv` en la interfaz).
fn neutralize(c: &str) -> String {
    if c.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{c}")
    } else {
        c.to_owned()
    }
}

/// CSV con el dialecto del idioma (`es`: `;` — el que espera Excel en español; `en`: `,`), todas las celdas entre comillas
/// y `\r\n` entre filas. Sin BOM: lo añade quien escribe el archivo.
pub fn to_csv_l(l: Locale, rows: &[Vec<String>]) -> String {
    let sep = l.csv_separator().to_string();
    rows.iter()
        .map(|r| r.iter().map(|c| format!("\"{}\"", neutralize(c).replace('"', "\"\""))).collect::<Vec<_>>().join(&sep))
        .collect::<Vec<_>>()
        .join("\r\n")
}

/// CSV en español (`;`).
pub fn to_csv(rows: &[Vec<String>]) -> String {
    to_csv_l(Locale::Es, rows)
}

fn strings<const N: usize>(a: [&str; N]) -> Vec<String> {
    a.iter().map(ToString::to_string).collect()
}

fn status_label(l: Locale, s: LotStatus) -> String {
    tr(
        l,
        match s {
            LotStatus::Sealed => "engine.report.sealed",
            LotStatus::Skipped => "engine.report.skipped",
            LotStatus::Failed => "engine.report.failed",
        },
        &[],
    )
}

/// Motivo corto por el que un pendiente quedó fuera (el mismo texto que muestra la interfaz).
fn reason(l: Locale, s: DocStatus) -> String {
    let key = match s {
        DocStatus::Ok => "pending",
        DocStatus::NeedsPassword | DocStatus::WrongPassword => "protected",
        DocStatus::Corrupt => "corrupt",
        DocStatus::Unreadable => "unreadable",
        DocStatus::ZeroPages => "zeroPages",
        DocStatus::CloudOnly => "cloudOnly",
        DocStatus::InUse => "inUse",
        DocStatus::AllBlank => "allBlank",
    };
    tr(l, &format!("engine.report.reason.{key}"), &[])
}

/// Causa y detalle de un pendiente para `Pendientes_…csv` (spec §8.4).
fn cause(l: Locale, s: DocStatus) -> (String, String) {
    let key = match s {
        DocStatus::Ok => "pending",
        DocStatus::NeedsPassword => "needsPassword",
        DocStatus::WrongPassword => "wrongPassword",
        DocStatus::Corrupt => "corrupt",
        DocStatus::Unreadable => "unreadable",
        DocStatus::ZeroPages => "zeroPages",
        DocStatus::CloudOnly => "cloudOnly",
        DocStatus::InUse => "inUse",
        DocStatus::AllBlank => "allBlank",
    };
    (tr(l, &format!("engine.report.cause.{key}"), &[]), tr(l, &format!("engine.report.detail.{key}"), &[]))
}

/// Valor de la columna `verificacion` de un lote: la clave estable del nivel y, si el lote no pasó, `fallo: ` con la causa en el idioma de la petición.
fn verify_cell(r: &LotResult) -> String {
    match r.verified {
        Some(Verified::Failed) => format!("{}: {}", Verified::Failed.report_key(), r.error.clone().unwrap_or_default()),
        Some(v) => v.report_key().to_owned(),
        None => String::new(),
    }
}

/// Cómo se llama el lote `n` en su parte `part`: `3`, `3b`, `3c`…
pub fn lot_label(n: u32, part: u32) -> String {
    format!("{n}{}", crate::naming::part_suffix(part))
}

/// Nota de un lote re-cortado por peso: de qué lote salió, cómo se dividió y cuánto pesaba (spec re-corte §4.5).
fn recut_note(l: Locale, results: &[LotResult], r: &LotResult) -> Option<String> {
    let info = r.recut.as_ref()?;
    let labels: Vec<String> = results.iter().filter(|x| x.n == r.n).map(|x| lot_label(x.n, x.part)).collect();
    Some(tr(
        l,
        "engine.report.recutNote",
        &[
            ("from", r.n.to_string()),
            ("parts", crate::i18n::join_list(l, &labels)),
            ("first", info.first_bytes.to_string()),
            ("limit", info.limit_bytes.to_string()),
            ("part", r.bytes.to_string()),
        ],
    ))
}

/// Motivo del lote fallido, con el PDF de entrada al que se refiere («Archivo: a.pdf») si el motor lo averiguó.
fn error_note(l: Locale, r: &LotResult) -> Option<String> {
    let file = r.error_msg.as_ref().and_then(|m| m.params.get(crate::engine::classify::FILE));
    match (&r.error, file) {
        (Some(e), Some(f)) => Some(format!("{e} · {}", tr(l, "engine.report.errorFile", &[("file", f.clone())]))),
        (e, _) => e.clone(),
    }
}

/// Nota de una fila: «excede el límite", si lleva hoja índice, el re-corte por peso, el motivo del lote, su aviso y lo que pasó
/// con el original, separados por « · ».
fn note_of(l: Locale, results: &[LotResult], r: &LotResult, d: &LotDoc) -> String {
    // «Faltan piezas» no es un fallo de este documento: va en la columna `destino_original`, no como nota.
    let original = d
        .original
        .as_ref()
        .filter(|o| !is_missing_pieces(o))
        .and_then(|o| o.error.as_ref())
        .map(|e| tr(l, "engine.report.originalNotMoved", &[("error", e.clone())]));
    let piece = d.piece.map(|p| {
        tr(l, "engine.report.piece", &[("n", p.n.to_string()), ("total", p.total.to_string()), ("from", p.from.to_string()), ("to", p.to.to_string())])
    });
    let advanced = d.from_pos.map(|from| tr(l, "engine.report.advanced", &[("from", from.to_string())]));
    let omitted = (!d.omitted.is_empty()).then(|| {
        let pages: Vec<String> = d.omitted.iter().map(u32::to_string).collect();
        tr(l, "engine.report.blankOmitted", &[("pages", crate::i18n::join_list(l, &pages))])
    });
    let marked = (!d.blank_marked.is_empty()).then(|| tr(l, "engine.report.blankMarked", &[("count", d.blank_marked.len().to_string())]));
    let index = (r.index_pages > 0).then(|| tr(l, "engine.report.indexNote", &[("pages", r.index_pages.to_string())]));
    let normalized = (r.normalized > 0).then(|| tr(l, "engine.report.normalized", &[("count", r.normalized.to_string())]));
    let exceeds = r.exceeds.then(|| tr(l, "engine.report.exceeds", &[]));
    let lost = (r.status == LotStatus::Sealed).then(|| features_note(l, d.features)).flatten();
    let parts = [piece, advanced, omitted, marked, exceeds, index, normalized, lost, recut_note(l, results, r), error_note(l, r), r.warning.clone(), original];
    parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

/// Lo que la unión no conservó de este documento (spec §17 R2, medido con qpdf): la firma digital queda invalidada, el XFA se descarta
/// y las capas se pierden. Solo en lotes sellados: si el lote no se unió, no se perdió nada.
fn features_note(l: Locale, f: crate::engine::DocFeatures) -> Option<String> {
    let keys = [(f.signed, "engine.report.signedLost"), (f.xfa, "engine.report.xfaLost"), (f.layers, "engine.report.layersLost")];
    let parts: Vec<String> = keys.into_iter().filter(|(on, _)| *on).map(|(_, k)| tr(l, k, &[])).collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

fn is_missing_pieces(o: &crate::merge::OriginalOutcome) -> bool {
    o.error_msg.as_ref().is_some_and(|m| m.code == "engine.originals.missingPieces")
}

/// Posición original (desde 1) de cada documento de los resultados, en el orden en que aparecen. Sin documentos adelantados es el
/// propio orden; un adelantado (`from_pos`) ocupa su posición original y los demás conservan su orden relativo (spec A criterio 6).
fn original_positions(results: &[LotResult]) -> Vec<u32> {
    let docs: Vec<&LotDoc> = results.iter().flat_map(|r| r.docs.iter()).collect();
    let n = docs.len();
    let mut advanced: Vec<(usize, u32)> = docs.iter().enumerate().filter_map(|(i, d)| d.from_pos.map(|p| (i, p))).collect();
    if advanced.is_empty() {
        return (1..=n as u32).collect();
    }
    advanced.sort_by_key(|&(i, p)| (p, i));
    let moved: std::collections::HashSet<usize> = advanced.iter().map(|&(i, _)| i).collect();
    let mut rest = (0..n).filter(|i| !moved.contains(i));
    let mut pending = advanced.into_iter().peekable();
    let mut out = vec![0u32; n];
    for pos in 1..=n as u32 {
        match pending.next_if(|&(_, p)| p <= pos) {
            Some((i, _)) => out[i] = pos,
            None => {
                if let Some(i) = rest.next() {
                    out[i] = pos;
                }
            }
        }
    }
    // Un `from_pos` fuera de rango (no debería pasar) queda al final en vez de en 0.
    for (i, _) in pending {
        out[i] = n as u32;
    }
    out
}

/// Filas del reporte principal (spec §8.2): cabecera, una por documento de cada lote y, al final, una por cada
/// pendiente (solo nombre y motivo: nunca ruta ni contraseña). La columna `lote` lleva la letra de las partes de un
/// lote re-cortado por peso (`3`, `3b`…).
pub fn report_rows_l(l: Locale, results: &[LotResult], left_out: &[LeftOut]) -> Vec<Vec<String>> {
    let with_omitted = results.iter().any(|r| r.docs.iter().any(|d| !d.omitted.is_empty()));
    let with_verify = results.iter().any(|r| r.verified.is_some_and(|v| v != Verified::Fast));
    let mut header = strings(REPORT_HEADER);
    if with_omitted {
        header.push(OMITTED_COLUMN.to_owned());
    }
    if with_verify {
        header.push(VERIFY_COLUMN.to_owned());
    }
    let width = header.len();
    let mut rows = vec![header];
    let positions = original_positions(results);
    let mut seen = 0usize;
    for r in results {
        for (i, d) in r.docs.iter().enumerate() {
            let order = positions[seen];
            seen += 1;
            let mut row = vec![
                lot_label(r.n, r.part),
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
                status_label(l, r.status),
                note_of(l, results, r, d),
                d.original.as_ref().and_then(|o| o.target.clone().or_else(|| is_missing_pieces(o).then(|| o.error.clone()).flatten())).unwrap_or_default(),
            ];
            if with_omitted {
                row.push(crate::blank::join_pages(&d.omitted));
            }
            if with_verify {
                row.push(verify_cell(r));
            }
            rows.push(row);
        }
    }
    for lo in left_out {
        let mut row = vec![String::new(); width];
        row[4] = lo.name.clone();
        row[11] = tr(l, "engine.report.pending", &[]);
        row[12] = tr(l, "engine.report.notJoined", &[("reason", reason(l, lo.status))]);
        rows.push(row);
    }
    rows
}

pub fn report_rows(results: &[LotResult], left_out: &[LeftOut]) -> Vec<Vec<String>> {
    report_rows_l(Locale::Es, results, left_out)
}

/// Filas de `Pendientes_…csv` (spec §8.4): `documento · ruta · causa · detalle`.
pub fn pending_rows_l(l: Locale, left_out: &[LeftOut]) -> Vec<Vec<String>> {
    let mut rows = vec![strings(PENDING_HEADER)];
    for lo in left_out {
        let (c, detail) = cause(l, lo.status);
        rows.push(vec![lo.name.clone(), lo.path.clone(), c, detail]);
    }
    rows
}

pub fn pending_rows(left_out: &[LeftOut]) -> Vec<Vec<String>> {
    pending_rows_l(Locale::Es, left_out)
}

fn yes_no(l: Locale, b: bool) -> String {
    tr(l, if b { "engine.report.summary.yes" } else { "engine.report.summary.no" }, &[])
}

fn limit_or_none(l: Locale, v: Option<String>) -> String {
    v.unwrap_or_else(|| tr(l, "engine.report.summary.noLimit", &[]))
}

fn order_label(l: Locale, key: &str) -> String {
    let k = match key {
        "name" | "modified" | "created" | "size" | "pages" => key,
        _ => "natural",
    };
    tr(l, &format!("engine.report.summary.order.{k}"), &[])
}

/// Filas de `Resumen_…csv` (spec §8.2): `campo · valor` con los totales, el tiempo, las reglas y la versión de la app.
/// Las claves (`campo`) son estables en todo idioma; los valores siguen al idioma.
pub fn summary_rows_l(l: Locale, req: &MergeRequest, results: &[LotResult], elapsed: Duration, now: &chrono::DateTime<chrono::Local>) -> Vec<Vec<String>> {
    let count = |s: LotStatus| results.iter().filter(|r| r.status == s).count();
    let sealed = || results.iter().filter(|r| r.status == LotStatus::Sealed);
    let docs: usize = sealed().map(|r| r.docs.len()).sum();
    let pages: u32 = sealed().map(|r| r.pages).sum();
    let rules = &req.extras.rules;
    let dec = l.decimal().to_string();
    let mb = |b: u64| format!("{}", b as f64 / 1_048_576.0).replace('.', &dec);
    let originals = tr(
        l,
        match req.originals {
            OriginalsMode::Keep => "engine.report.summary.originals.keep",
            OriginalsMode::Copy => "engine.report.summary.originals.copy",
            OriginalsMode::Move => "engine.report.summary.originals.move",
        },
        &[],
    );
    let originals_dir = if req.originals == OriginalsMode::Keep { String::new() } else { crate::originals::originals_dir(req).to_string_lossy().into_owned() };
    let recut_lots = {
        let mut ns: Vec<u32> = results.iter().filter(|r| r.recut.is_some()).map(|r| r.n).collect();
        ns.dedup();
        ns.len()
    };
    let extra_parts = results.iter().filter(|r| r.part > 1).count();
    // Nombres de lote que hubo que acortar para que la ruta cupiera en Windows (P8).
    let shortened = results.iter().filter(|r| r.warning_msgs.iter().any(|m| m.code == "engine.naming.shortened")).count();
    let kv = |k: &str, v: String| vec![k.to_owned(), v];
    let mut rows = vec![
        strings(["campo", "valor"]),
        kv("version_app", env!("CARGO_PKG_VERSION").to_owned()),
        kv("fecha", now.format("%Y-%m-%d").to_string()),
        kv("hora", now.format("%H:%M").to_string()),
        kv("tiempo_segundos", format!("{:.1}", elapsed.as_secs_f64()).replace('.', &dec)),
        kv("lotes_sellados", count(LotStatus::Sealed).to_string()),
        kv("lotes_omitidos", count(LotStatus::Skipped).to_string()),
        kv("lotes_fallidos", count(LotStatus::Failed).to_string()),
        kv("lotes_recortados", recut_lots.to_string()),
        kv("partes_extra", extra_parts.to_string()),
        kv("nombres_acortados", shortened.to_string()),
        kv("documentos_unidos", docs.to_string()),
        kv("paginas_unidas", pages.to_string()),
        kv("pendientes_fuera", req.extras.left_out.len().to_string()),
        kv("limite_paginas", limit_or_none(l, rules.max_pages.map(|p| p.to_string()))),
        kv("limite_peso_mb", limit_or_none(l, rules.max_bytes.map(mb))),
        kv("holgura_porcentaje", rules.slack_percent.to_string()),
        kv("recorte_por_peso", yes_no(l, rules.recut_by_weight)),
        kv("orden", order_label(l, &rules.order)),
        kv("orden_descendente", yes_no(l, rules.descending)),
        kv(
            "optimizar_relleno",
            if rules.fill_lookahead > 0 { tr(l, "engine.report.summary.fill", &[("k", rules.fill_lookahead.to_string())]) } else { yes_no(l, false) },
        ),
        kv("dividir_documentos", yes_no(l, rules.split_oversized)),
        kv("salida", tr(l, if req.layout == Layout::Subfolder { "engine.report.summary.layout.subfolder" } else { "engine.report.summary.layout.flat" }, &[])),
        kv("plantilla", req.template.clone()),
        kv(
            "si_el_archivo_existe",
            tr(
                l,
                match req.conflict {
                    Conflict::Rename => "engine.report.summary.conflict.rename",
                    Conflict::Skip => "engine.report.summary.conflict.skip",
                    Conflict::Overwrite => "engine.report.summary.conflict.overwrite",
                },
                &[],
            ),
        ),
        kv("originales", originals),
        kv("carpeta_originales", originals_dir),
        kv("marcadores", yes_no(l, req.bookmarks)),
        kv("metadatos_del_lote", yes_no(l, req.extras.metadata)),
        kv("hoja_indice", yes_no(l, req.extras.index_sheet)),
        kv("verificar_duplicados", yes_no(l, req.extras.hashes)),
    ];
    // Solo con la función encendida: sin ella el resumen es el de siempre.
    if rules.blank_action == "mark" || rules.blank_action == "omit" {
        let omitted: usize = results.iter().filter(|r| r.status == LotStatus::Sealed).flat_map(|r| r.docs.iter()).map(|d| d.omitted.len()).sum();
        let key = if rules.blank_action == "omit" { "engine.report.summary.blank.omit" } else { "engine.report.summary.blank.mark" };
        rows.push(kv("paginas_en_blanco", tr(l, key, &[])));
        rows.push(kv("paginas_omitidas", omitted.to_string()));
    }
    if let Some(r) = &req.extras.retry {
        rows.push(kv("reintento", tr(l, "engine.report.retry", &[("n", r.attempt.to_string())])));
    }
    // Solo con la función encendida: «A4 (ajustar)», «Carta (rellenar)»…
    if let Some(spec) = &req.post.normalize {
        rows.push(kv("tamano_pagina", page_size_label(l, spec)));
    }
    // Solo con la función encendida (y sin nada de la clave: solo que se cifró).
    if results.iter().any(|r| r.encrypted) {
        rows.push(kv("cifrado_salida", tr(l, "engine.report.summary.encrypted", &[])));
    }
    if req.post.verify != crate::engine::VerifyLevel::Fast {
        let (wanted, key) = match req.post.verify {
            crate::engine::VerifyLevel::Full => (Verified::Full, "full"),
            _ => (Verified::Standard, "standard"),
        };
        let total = results.iter().filter(|r| r.verified.is_some()).count();
        let done = results.iter().filter(|r| r.verified == Some(wanted)).count();
        let level = tr(l, &format!("engine.report.summary.verifyLevel.{key}"), &[]);
        rows.push(kv("verificacion", tr(l, "engine.report.summary.verify", &[("level", level), ("done", done.to_string()), ("total", total.to_string())])));
    }
    rows
}

/// «A4 (ajustar)», «Carta (rellenar, forzar vertical)», «la de la primera página del lote (ajustar)»…
fn page_size_label(l: Locale, spec: &crate::engine::NormalizeSpec) -> String {
    use crate::engine::{FitMode, PageTarget};
    let size = match spec.target {
        PageTarget::A4 => tr(l, "engine.report.summary.size.a4", &[]),
        PageTarget::Letter => tr(l, "engine.report.summary.size.letter", &[]),
        PageTarget::First => tr(l, "engine.report.summary.size.first", &[]),
        PageTarget::Custom { w, h } => tr(l, "engine.report.summary.size.custom", &[("w", crate::engine::normalize::num(w)), ("h", crate::engine::normalize::num(h))]),
    };
    let mode = match (spec.mode, spec.keep_orientation) {
        (FitMode::Fit, true) => "engine.report.summary.modeFit",
        (FitMode::Fill, true) => "engine.report.summary.modeFill",
        (FitMode::Fit, false) => "engine.report.summary.modeFitPortrait",
        (FitMode::Fill, false) => "engine.report.summary.modeFillPortrait",
    };
    tr(l, "engine.report.summary.pageSize", &[("size", size), ("mode", tr(l, mode, &[]))])
}

pub fn summary_rows(req: &MergeRequest, results: &[LotResult], elapsed: Duration, now: &chrono::DateTime<chrono::Local>) -> Vec<Vec<String>> {
    summary_rows_l(Locale::Es, req, results, elapsed, now)
}

/// Calcula el `sha256` de cada documento de los resultados. La caché de `dupes` evita releer lo que la
/// verificación de duplicados ya leyó; un archivo que ya no se puede leer queda sin huella.
pub fn attach_hashes(results: &mut [LotResult]) {
    for d in results.iter_mut().flat_map(|r| r.docs.iter_mut()) {
        d.sha256 = crate::dupes::sha256_hex(Path::new(&d.path)).ok();
    }
}

fn write_one(l: Locale, dir: &Path, name: &str, rows: &[Vec<String>]) -> Result<PathBuf, String> {
    let (mut file, path) = crate::originals::create_unique(dir, name).map_err(|e| Msg::new("engine.report.writeCreate").with("name", name).with("detail", e).render(l))?;
    let write = file
        .write_all(format!("\u{FEFF}{}", to_csv_l(l, rows)).as_bytes())
        .and_then(|()| file.flush())
        .and_then(|()| file.sync_all());
    drop(file);
    if let Err(e) = write {
        let _ = fs::remove_file(crate::originals::long(&path));
        return Err(Msg::new("engine.report.writeFail").with("name", name).with("detail", e).render(l));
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
    // Un reintento se nombra con el reloj de la corrida original y el sufijo `_reintentoN`: queda junto al reporte que no se reescribe.
    let retry = req.extras.retry.as_ref();
    let clock = retry.and_then(RetryInfo::clock).unwrap_or(*now).format("%Y-%m-%d_%H-%M");
    let stamp = retry.map_or_else(|| clock.to_string(), |r| format!("{clock}_reintento{}", r.attempt));
    let left_out = &req.extras.left_out;
    let l = Locale::parse(&req.extras.locale);
    let mut plan = vec![(ReportKind::Report, format!("Reporte_{stamp}.csv"), report_rows_l(l, results, left_out))];
    if !left_out.is_empty() {
        plan.push((ReportKind::Pending, format!("Pendientes_{stamp}.csv"), pending_rows_l(l, left_out)));
    }
    if req.extras.summary {
        plan.push((ReportKind::Summary, format!("Resumen_{stamp}.csv"), summary_rows_l(l, req, results, elapsed, now)));
    }
    let mut out = Reports { dir: req.dest.to_string_lossy().into_owned(), ..Reports::default() };
    for (kind, name, rows) in plan {
        match write_one(l, &req.dest, &name, &rows) {
            Ok(path) => out.files.push(ReportFile { kind, path: path.to_string_lossy().into_owned() }),
            Err(e) => out.errors.push(e),
        }
    }
    Some(out)
}

#[cfg(test)]
#[path = "report_tests.rs"]
mod tests;
