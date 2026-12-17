use crate::engine::{EngineError, MergeInput, PdfMerger, Secret};
use crate::i18n::{Locale, Msg};
use crate::naming::{self, NameVars};
use crate::pathsafe;
use crate::space::{self, Space};
use crate::steps;
use crate::verify::{self, Verified as LotVerified};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[path = "merge_normalize.rs"]
mod merge_normalize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Layout {
    Flat,
    Subfolder,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Conflict {
    Rename,
    Skip,
    Overwrite,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotJob {
    pub n: u32,
    pub inputs: Vec<MergeInput>,
    pub first: String,
    pub last: String,
    /// Nombre de la carpeta que contiene el primer documento (`{carpeta}`).
    #[serde(default)]
    pub folder: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    pub lots: Vec<LotJob>,
    pub dest: PathBuf,
    pub template: String,
    pub layout: Layout,
    pub conflict: Conflict,
    /// Qué hacer con los originales de los lotes sellados (spec §5.5). Por defecto, dejarlos.
    #[serde(default)]
    pub originals: OriginalsMode,
    /// Carpeta de «procesados»; vacía = `Procesados` dentro del destino (spec D4).
    #[serde(default)]
    pub originals_dir: String,
    /// Añadir un marcador por documento de origen en cada lote (spec §5.7).
    #[serde(default)]
    pub bookmarks: bool,
    /// Reportes automáticos, metadatos, reglas aplicadas, idioma y re-corte por peso (`extras.rules.recut_by_weight`).
    #[serde(default)]
    pub extras: crate::report::Extras,
    /// Identidad de la corrida: el motor la repite en cada `Progress` y en `Finished` para que la interfaz ignore lo ajeno.
    #[serde(default)]
    pub run_id: Option<String>,
    /// Pasos sobre el PDF ya unido (cifrado, normalizado, verificación). Todo opcional.
    #[serde(default)]
    pub post: PostProcess,
}

/// Pasos opcionales sobre cada PDF unido. Hoy solo la estructura y sus valores por defecto: cada spec (D, F, H) añade su paso.
/// `Debug` nunca imprime las claves (`EncryptSpec` las redacta) y `encrypt` no se serializa de vuelta.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostProcess {
    #[serde(default, skip_serializing)]
    pub encrypt: Option<crate::engine::EncryptSpec>,
    #[serde(default)]
    pub normalize: Option<crate::engine::NormalizeSpec>,
    /// `false` (por defecto): si normalizar falla, el lote falla; `true` lo sella sin normalizar y avisa.
    #[serde(default)]
    pub normalize_best_effort: bool,
    #[serde(default)]
    pub verify: crate::engine::VerifyLevel,
    #[serde(default)]
    pub verify_exhaustive: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Qué está pasando de verdad: `analyze` (verificar los documentos al empezar), `group` (fijar el plan), `merge` (un lote
    /// empieza), `index` (hoja índice del lote), `recut` (un lote pesó más que el límite y se vuelve a cortar), `seal` (un lote
    /// terminó: sellado, omitido o fallido) y, ya sin lotes en curso, `save` (huellas), `originals` y `reports`.
    pub phase: String,
    /// Lote en curso (o el último tratado en las fases finales); 0 mientras no hay ninguno.
    pub lot: u32,
    /// Lotes del plan más las partes extra que han salido de re-cortes por peso.
    pub lots_total: u32,
    pub pdfs_done: u32,
    pub pages_done: u32,
    pub lots_sealed: u32,
    pub pct: f64,
    /// Qué pasó con cada lote ya tratado, en orden. Es el dato real: la interfaz no tiene que deducirlo del orden.
    #[serde(default)]
    pub outcomes: Vec<LotMark>,
    /// Partes extra creadas hasta ahora por re-cortes por peso (ya incluidas en `lots_total`).
    #[serde(default)]
    pub extra_lots: u32,
    /// Identidad de la corrida a la que pertenece este progreso (la de `MergeRequest.run_id`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// El documento en curso dentro del lote que se une (P6). Un `Progress` antiguo, sin él, sigue deserializando.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<DocProgress>,
    /// La corrida está detenida esperando que la persona reanude (P3): la interfaz pasa de «Pausando…» a «En pausa».
    #[serde(default)]
    pub paused: bool,
    /// Documentos que cambiaron o desaparecieron desde el análisis y se dejaron fuera al verificar (P6).
    #[serde(default)]
    pub excluded: u32,
    /// Nombre final (sin extensión) del lote en curso o agrupado, ya con conflictos y acortado resueltos (P6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lot_name: Option<String>,
}

/// El documento que se está uniendo ahora dentro de su lote.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocProgress {
    /// Solo el nombre del archivo, nunca la ruta.
    pub name: String,
    /// Posición (desde 1) del documento en el lote y cuántos tiene.
    pub index: u32,
    pub total: u32,
    pub lot: u32,
    /// Fracción de las páginas del lote ya unidas (0 a 1).
    pub fraction: f32,
}

fn one() -> u32 {
    1
}

/// El desenlace de un lote (o de una parte de un lote re-cortado) ya tratado dentro del progreso en vivo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotMark {
    pub n: u32,
    pub status: LotStatus,
    /// 1 = el lote del plan; 2.. = partes extra de un re-corte por peso (letras `b`, `c`…).
    #[serde(default = "one")]
    pub part: u32,
}

/// Contadores de una corrida; de aquí salen todos los eventos de progreso.
struct Tally {
    total: u32,
    all_pages: u32,
    pdfs_done: u32,
    pages_done: u32,
    sealed: u32,
    extra: u32,
    outcomes: Vec<LotMark>,
    run_id: Option<String>,
    doc: Option<DocProgress>,
    paused: bool,
    excluded: u32,
    lot_name: Option<String>,
}

impl Tally {
    fn new(total: u32, all_pages: u32, run_id: Option<String>) -> Self {
        Self { total, all_pages, pdfs_done: 0, pages_done: 0, sealed: 0, extra: 0, outcomes: Vec::new(), run_id, doc: None, paused: false, excluded: 0, lot_name: None }
    }

    fn progress(&self, phase: &str, lot: u32) -> Progress {
        Progress {
            doc: self.doc.clone(),
            paused: self.paused,
            excluded: self.excluded,
            lot_name: self.lot_name.clone(),
            phase: phase.into(),
            lot,
            lots_total: self.total + self.extra,
            pdfs_done: self.pdfs_done,
            pages_done: self.pages_done,
            lots_sealed: self.sealed,
            pct: if self.all_pages == 0 { 1.0 } else { f64::from(self.pages_done) / f64::from(self.all_pages) },
            outcomes: self.outcomes.clone(),
            extra_lots: self.extra,
            run_id: self.run_id.clone(),
        }
    }
}

/// Progreso de las fases finales (huellas, originales, reportes) a partir de los resultados ya reunidos.
pub fn progress_after(req: &MergeRequest, results: &[LotResult], phase: &str) -> Progress {
    let mut tally = Tally::new(req.lots.len() as u32, req.lots.iter().flat_map(|l| l.inputs.iter()).map(MergeInput::selected_pages).sum(), req.run_id.clone());
    tally.extra = results.iter().filter(|r| r.part > 1).count() as u32;
    let mut counted: HashSet<u32> = HashSet::new();
    for r in results {
        // Un lote re-cortado tiene varios resultados con el mismo `n`: sus documentos cuentan una sola vez.
        if counted.insert(r.n) {
            if let Some(job) = req.lots.iter().find(|l| l.n == r.n) {
                tally.pdfs_done += job.inputs.len() as u32;
                tally.pages_done += job.inputs.iter().map(MergeInput::selected_pages).sum::<u32>();
            }
        }
        tally.sealed += u32::from(r.status == LotStatus::Sealed);
        tally.outcomes.push(LotMark { n: r.n, status: r.status, part: r.part });
    }
    tally.progress(phase, results.last().map_or(0, |r| r.n))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LotStatus {
    Sealed,
    Skipped,
    Failed,
}

/// Un lote que superó el límite de peso y se dividió (spec re-corte §4.1). Solo bytes y contadores: nunca contraseñas.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecutInfo {
    /// Peso real del primer intento del lote original (el que superó el límite).
    pub first_bytes: u64,
    pub limit_bytes: u64,
    /// Uniones extra que hizo falta hacer para este lote (1 o 2 por parte).
    pub attempts: u32,
    /// Esta parte es la inicial (true) o una continuación (false).
    pub head: bool,
    /// Cuántas partes salieron del lote original.
    pub parts: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotResult {
    pub n: u32,
    /// 1 = el lote del plan; 2.. = continuaciones de un re-corte por peso (el nombre lleva `b`, `c`…).
    #[serde(default = "one")]
    pub part: u32,
    pub file: Option<String>,
    pub pages: u32,
    pub bytes: u64,
    pub status: LotStatus,
    pub error: Option<String>,
    /// Ruta completa del PDF sellado (para verificarlo antes de tocar sus originales).
    #[serde(default)]
    pub output: Option<String>,
    /// Aviso de un lote sellado que quedó incompleto en algo accesorio (p. ej. sin marcadores).
    #[serde(default)]
    pub warning: Option<String>,
    /// Mismo `error` con código y parámetros: la interfaz lo traduce al idioma ACTUAL; `error` queda en el de la petición.
    #[serde(default)]
    pub error_msg: Option<Msg>,
    /// Los avisos con código y parámetros (`warning` es su texto unido por « · »).
    #[serde(default)]
    pub warning_msgs: Vec<Msg>,
    /// El lote tiene un único documento que excede el límite (spec §5.10): se anota en el reporte.
    #[serde(default)]
    pub exceeds: bool,
    /// Páginas de la hoja índice antepuesta al lote (0 = sin hoja índice). `pages` ya las cuenta.
    #[serde(default)]
    pub index_pages: u32,
    /// `Some` si este lote es una parte de un lote re-cortado por peso real.
    #[serde(default)]
    pub recut: Option<RecutInfo>,
    /// Documentos de origen con su posición dentro del lote y lo que pasó con su original.
    #[serde(default)]
    pub docs: Vec<LotDoc>,
    /// El PDF sellado va cifrado con AES-256 (spec D). Solo un booleano: nunca lleva la clave ni su longitud.
    #[serde(default)]
    pub encrypted: bool,
    /// Qué se verificó de verdad (spec H); `None` con el nivel «rápido» (nada más que las páginas y el peso de siempre).
    #[serde(default)]
    pub verified: Option<LotVerified>,
    /// Páginas a las que se les cambió el tamaño (spec F); 0 = ninguna (función apagada, o todas ya cumplían, o no se pudo en «mejor esfuerzo»).
    #[serde(default)]
    pub normalized: u32,
}

/// Un documento de origen dentro de un lote (spec §8.2).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotDoc {
    pub name: String,
    pub path: String,
    /// Páginas que aporta al lote (las seleccionadas si es una pieza o lleva páginas omitidas).
    pub pages: u32,
    /// Pieza de un documento dividido (`None` si el documento entra entero).
    #[serde(default)]
    pub piece: Option<crate::engine::PieceInfo>,
    /// Posición original (desde 1) si «optimizar relleno» adelantó este documento; `None` si no se movió.
    #[serde(default)]
    pub from_pos: Option<u32>,
    /// Páginas del archivo que se dejaron fuera de la unión por estar en blanco (spec C), desde 1.
    #[serde(default)]
    pub omitted: Vec<u32>,
    /// Páginas detectadas en blanco que NO se omitieron (acción «Marcar»); solo informativo.
    #[serde(default)]
    pub blank_marked: Vec<u32>,
    /// Firma, XFA o capas del original, que la unión no conserva (spec §17 R2): solo para la nota del reporte.
    #[serde(default)]
    pub features: crate::engine::DocFeatures,
    /// Primera y última página que ocupa en el lote (desde 1).
    pub start_page: u32,
    pub end_page: u32,
    pub size: Option<u64>,
    /// Huella SHA-256 (hex) del contenido; solo si «Verificar duplicados» está activo.
    #[serde(default)]
    pub sha256: Option<String>,
    /// Qué se hizo con el original; `None` si no se actuó sobre él (dejar, lote no sellado…).
    #[serde(default)]
    pub original: Option<OriginalOutcome>,
}

/// Resultado de copiar o mover un original: el destino si se hizo, el error si no.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalOutcome {
    pub target: Option<String>,
    /// El motivo ya redactado en el idioma de la petición (reportes, historial antiguo).
    pub error: Option<String>,
    /// El mismo motivo con código, para que la interfaz lo traduzca al idioma ACTUAL.
    #[serde(default)]
    pub error_msg: Option<Msg>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OriginalsMode {
    #[default]
    Keep,
    Copy,
    Move,
}

pub fn unique_path(p: &Path) -> PathBuf {
    if !p.exists() {
        return p.to_path_buf();
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let dir = p.parent().unwrap_or_else(|| Path::new(""));
    (2..)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|c| !c.exists())
        .expect("rango infinito")
}

/// Mensaje (con código) si el archivo ya no está o su tamaño o fecha difieren de los que vio el análisis (spec §13).
/// Sin tamaño ni fecha esperados no se comprueba nada.
pub(crate) fn changed_msg(input: &MergeInput) -> Option<Msg> {
    if input.size.is_none() && input.modified.is_none() {
        return None;
    }
    let name = input.path.file_name().map_or_else(|| input.path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let Ok(meta) = fs::metadata(&input.path) else {
        return Some(Msg::new("engine.changed.gone").with("name", name));
    };
    // OneDrive pudo liberar el espacio del archivo después del análisis: leerlo lo descargaría, así que se excluye con aviso.
    if crate::cloud::is_cloud_only(&input.path) {
        return Some(Msg::new("engine.changed.cloud").with("name", name));
    }
    if input.size.is_some_and(|s| s != meta.len()) {
        return Some(Msg::new("engine.changed.size").with("name", name));
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64);
    if input.modified.is_some_and(|m| m != modified) {
        return Some(Msg::new("engine.changed.modified").with("name", name));
    }
    None
}

/// Mismo aviso en español como texto (lo usan el análisis y los originales).
pub(crate) fn changed_since_analysis(input: &MergeInput) -> Option<String> {
    changed_msg(input).map(|m| m.render(Locale::Es))
}

/// Los documentos del lote con las páginas que ocupan dentro de él.
fn lot_docs(job: &LotJob) -> Vec<LotDoc> {
    let mut next = 1u32;
    job.inputs
        .iter()
        .map(|i| {
            let start = next;
            let pages = i.selected_pages();
            next += pages;
            LotDoc {
                name: i.display_name(),
                path: i.path.to_string_lossy().into_owned(),
                pages,
                piece: i.piece,
                from_pos: i.from_pos,
                omitted: i.omitted_pages(),
                blank_marked: i.blank_marked.clone(),
                features: i.features,
                start_page: start,
                end_page: next.saturating_sub(1).max(start),
                size: i.size.or_else(|| fs::metadata(&i.path).ok().map(|m| m.len())),
                sha256: None,
                original: None,
            }
        })
        .collect()
}

/// La hoja índice del lote: cada documento con su página de inicio, contando la propia hoja (que ocupa las primeras).
fn index_sheet(job: &LotJob, lot_name: &str, locale: Locale) -> crate::indexsheet::IndexSheet {
    let offset = crate::indexsheet::page_count(job.inputs.len());
    let mut page = 1 + offset;
    let entries = job
        .inputs
        .iter()
        .map(|i| {
            let entry = (i.display_stem(), page);
            page += i.selected_pages();
            entry
        })
        .collect();
    crate::indexsheet::IndexSheet { title: lot_name.to_owned(), entries, locale, page: None }
}

/// Mueve los marcadores de un documento a su sitio dentro del lote: `offset` es la página anterior a la suya.
/// Un destino fuera de las páginas del documento se queda sin destino (solo título) en vez de apuntar a otro.
/// Posición (desde 1) que ocupa la página `p` del documento entre las páginas seleccionadas; `None` si no está entre ellas.
/// Sin rangos se seleccionan las `pages` del documento.
fn selected_position(p: u32, pages: u32, ranges: &[crate::engine::PageRange]) -> Option<u32> {
    if p < 1 || p > pages {
        return None;
    }
    if ranges.is_empty() {
        return Some(p);
    }
    let mut before = 0u32;
    for r in ranges {
        if p >= r.from && p <= r.to {
            return Some(before + (p - r.from) + 1);
        }
        before += r.to - r.from + 1;
    }
    None
}

/// Como `shift_outline`, pero solo con las páginas seleccionadas (`ranges`): un destino fuera de ellas se queda sin destino y los
/// de dentro se renumeran a su posición en la entrada recortada.
fn shift_outline_clipped(marks: &[crate::engine::Bookmark], offset: u32, pages: u32, ranges: &[crate::engine::PageRange]) -> Vec<crate::engine::Bookmark> {
    marks
        .iter()
        .map(|m| crate::engine::Bookmark {
            title: m.title.clone(),
            page: selected_position(m.page, pages, ranges).map_or(0, |q| q + offset),
            kids: shift_outline_clipped(&m.kids, offset, pages, ranges),
            open: m.open,
            view: m.view.clone(),
        })
        .collect()
}

/// Un marcador por documento (su nombre sin extensión, en su primera página dentro del lote, tras las `offset` de la hoja índice) con, anidados bajo él,
/// los marcadores que el documento ya traía (spec §8.3). Devuelve también los avisos de los documentos cuyos marcadores
/// no se pudieron leer: ese documento queda sin anidados, pero su marcador y los demás se escriben igualmente.
fn lot_bookmarks(job: &LotJob, merger: &dyn PdfMerger, offset: u32) -> (Vec<crate::engine::Bookmark>, Vec<Msg>) {
    let mut page = 1 + offset;
    let mut warnings: Vec<Msg> = Vec::new();
    let marks = job
        .inputs
        .iter()
        .map(|i| {
            let mut mark = crate::engine::Bookmark::at(i.display_stem(), page);
            match merger.source_outline(i) {
                Ok(own) => {
                    mark.kids = shift_outline_clipped(&own, page - 1, i.pages, &i.ranges);
                    // Una pieza solo conserva los marcadores de su rango (spec B §2.4): los de fuera se descartan y se avisa una vez por lote.
                    if i.piece.is_some() {
                        mark.kids = prune_unanchored(mark.kids);
                        if count_marks(&own) > count_marks(&mark.kids) && !warnings.iter().any(|w| w.code == "engine.merge.outlineClipped") {
                            warnings.push(Msg::new("engine.merge.outlineClipped"));
                        }
                    }
                    mark.open = !mark.kids.is_empty();
                }
                Err(e) => {
                    let name = i.path.file_name().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
                    warnings.push(Msg::new("engine.merge.sourceOutline").with("name", name).with("detail", e));
                }
            }
            page += i.selected_pages();
            mark
        })
        .collect();
    (marks, warnings)
}

fn count_marks(marks: &[crate::engine::Bookmark]) -> usize {
    marks.iter().map(|m| 1 + count_marks(&m.kids)).sum()
}

/// Descarta los marcadores que se quedaron sin destino y sin hijos con destino (los de fuera del rango de una pieza).
fn prune_unanchored(marks: Vec<crate::engine::Bookmark>) -> Vec<crate::engine::Bookmark> {
    marks
        .into_iter()
        .filter_map(|mut m| {
            m.kids = prune_unanchored(std::mem::take(&mut m.kids));
            (m.page > 0 || !m.kids.is_empty()).then_some(m)
        })
        .collect()
}

fn size_label(bytes: u64) -> String {
    format!("{:.1}MB", bytes as f64 / (1024.0 * 1024.0)).replace('.', ",")
}

/// Limpia el `.part` (y la carpeta recién creada, si quedó vacía) cuando el lote se abandona sin
/// llegar a decidir su resultado: pánico del motor, cancelación a mitad de lote o un intento que se descarta
/// porque pesó más que el límite y el lote se va a re-cortar.
struct PartGuard {
    part: PathBuf,
    folder: Option<PathBuf>,
    armed: bool,
}

impl Drop for PartGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.part);
            if let Some(f) = &self.folder {
                let _ = fs::remove_dir(f);
            }
        }
    }
}

/// Reintentos máximos por lote (spec re-corte §1: «máximo 2 reintentos por lote», 3 uniones como mucho).
const MAX_RETRIES: u32 = 2;

/// Lo que pasa durante el sellado de un lote y la corrida necesita saber para informar.
enum Ev<'a> {
    /// Cambio de fase (`index`…).
    Phase(&'a str),
    /// Se descartó un intento por pesar de más: sale una parte extra y se vuelve a unir.
    Cut,
    /// Una parte (o el lote entero) quedó resuelta: sellada, omitida o fallida.
    Part(Box<LotResult>),
    /// Un tramo del lote terminó: documentos y páginas ya unidos, y el documento que viene (P3, P6).
    Doc { done_docs: u32, done_pages: u32, total_docs: u32, total_pages: u32, next: String },
    /// La corrida entró (`true`) o salió (`false`) de una pausa (P3).
    Paused(bool),
}

/// Ajustes de la corrida que las pruebas (y, en depuración, el e2e) pueden cambiar.
pub struct RunOpts {
    /// Esperas entre reintentos de una unión bloqueada por otro programa (P5).
    pub backoff: Vec<Duration>,
    /// De dónde sale el espacio libre (P7).
    pub space: Arc<dyn Space>,
    /// Topes de un tramo (P3): páginas y bytes de originales.
    pub step_pages: u32,
    pub step_bytes: u64,
}

impl RunOpts {
    /// Valores de producción.
    pub fn standard() -> Self {
        Self { backoff: crate::retry::LOCK_BACKOFF.to_vec(), space: Arc::new(space::RealSpace), step_pages: steps::STEP_PAGES, step_bytes: steps::STEP_BYTES }
    }

    /// Como `standard`; en compilaciones de depuración, y solo ahí, el e2e puede fijar el espacio libre (`VALI_E2E_FREE_BYTES`: tamaño de un
    /// volumen imaginario que solo contiene la carpeta de destino) y los topes de tramo (`VALI_E2E_STEP_PAGES`, `VALI_E2E_STEP_BYTES`).
    pub fn from_env() -> Self {
        #[allow(unused_mut)]
        let mut o = Self::standard();
        #[cfg(debug_assertions)]
        {
            let num = |k: &str| std::env::var(k).ok().and_then(|v| v.trim().parse::<u64>().ok());
            if let Some(limit) = num("VALI_E2E_FREE_BYTES") {
                o.space = Arc::new(space::QuotaSpace { limit });
            }
            if let Some(p) = num("VALI_E2E_STEP_PAGES") {
                o.step_pages = u32::try_from(p).unwrap_or(u32::MAX);
            }
            if let Some(b) = num("VALI_E2E_STEP_BYTES") {
                o.step_bytes = b;
            }
        }
        o
    }
}

impl Default for RunOpts {
    fn default() -> Self {
        Self::standard()
    }
}

/// Estado compartido de la corrida mientras se sellan lotes.
struct Run<'a> {
    req: &'a MergeRequest,
    merger: &'a dyn PdfMerger,
    now: &'a chrono::DateTime<chrono::Local>,
    cancel: &'a AtomicBool,
    pause: &'a AtomicBool,
    opts: &'a RunOpts,
    /// Reintentos de unión por archivos en uso que se hicieron en el intento en curso.
    lock_retries: u32,
    /// Una vez que un lote no cabe en el disco, los siguientes tampoco se intentan (se detiene limpiamente).
    out_of_space: Option<Msg>,
    locale: Locale,
    /// Lotes del plan: `{total}` en los nombres (los ya sellados no pueden cambiar).
    total: u32,
    sealed_now: HashSet<PathBuf>,
    /// Uniones de re-corte que aún se permiten en toda la corrida (evita bucles de coste en discos lentos).
    recut_left: u32,
    /// Tamaño de la primera página del lote ORIGINAL, fijado al empezar a sellarlo (spec F, decisión F3): todas las partes de un
    /// re-corte por peso se normalizan a él. `None` si la función no pide «primera página».
    first_page: Option<Result<(f64, f64), EngineError>>,
}

/// Un intento unido a `.part` que todavía no se selló: se mide, y se sella o se descarta.
struct Staged {
    base: LotResult,
    target: PathBuf,
    guard: PartGuard,
    warnings: Vec<Msg>,
    index_pages: u32,
    /// Peso real del `.part`, ya con hoja índice, marcadores, metadatos y cifrado; 0 si no hay límite de peso (no se mide).
    written_bytes: u64,
    /// El lote que se unió: la verificación compara el contenido de cada documento con su original (spec H).
    job: LotJob,
    /// Se escribieron marcadores en este `.part`: la verificación los busca.
    bookmarks: bool,
}

enum Attempt {
    /// Cancelado a mitad: no queda nada y el lote no se informa.
    Cancelled,
    /// Resuelto sin llegar a unir (omitido) o fallido.
    Done(Box<LotResult>),
    Staged(Box<Staged>),
}

/// `text` sin ninguna de las claves del cifrado de salida (la última red de seguridad antes de que un texto salga de este módulo).
fn secrets_removed(text: &str, spec: &crate::engine::EncryptSpec) -> String {
    let keys: Vec<&str> = [spec.user.as_ref(), spec.owner.as_ref()].into_iter().flatten().map(Secret::expose).collect();
    crate::engine::qpdf::redact_secrets(text, &keys)
}

fn warnings_text(w: &[Msg], l: Locale) -> Option<String> {
    (!w.is_empty()).then(|| w.iter().map(|m| m.render(l)).collect::<Vec<_>>().join(" · "))
}

impl Staged {
    /// Verifica el `.part` según el nivel pedido (spec H) y, solo si pasa, lo renombra al nombre definitivo. Un lote que no pasa la
    /// verificación queda fallido y se borra (nunca se sella ni se tocan sus originales); un fallo al renombrar también lo deja fallido
    /// y limpia. `None` = la persona canceló durante la verificación: no queda nada y el lote no se informa.
    fn seal(self, run: &mut Run, step: &mut dyn FnMut(Ev), extra: Vec<Msg>) -> Option<LotResult> {
        let Staged { mut base, target, mut guard, mut warnings, index_pages, job, bookmarks, .. } = self;
        warnings.extend(extra);
        let level = run.req.post.verify;
        if level != crate::engine::VerifyLevel::Fast {
            step(Ev::Phase("verify"));
            let docs: Vec<verify::VerifyDoc> = job
                .inputs
                .iter()
                .zip(&base.docs)
                .map(|(i, d)| verify::VerifyDoc {
                    title: i.display_stem(),
                    path: i.path.as_path(),
                    password: i.password.as_ref().map(Secret::expose),
                    src_page: i.ranges.first().map_or(1, |r| r.from),
                    lot_page: d.start_page + index_pages,
                })
                .collect();
            let plan = verify::VerifyPlan {
                pdf: &guard.part,
                expected_pages: base.pages + index_pages,
                docs: &docs,
                bookmarks,
                index_pages,
                encrypt: run.req.post.encrypt.as_ref(),
                level,
                exhaustive: run.req.post.verify_exhaustive,
                locale: run.locale,
            };
            let outcome = verify::verify(&plan, run.merger, run.merger.verify_reader(), run.cancel);
            if outcome.cancelled {
                return None; // el guardián, aún armado, retira el `.part`
            }
            warnings.extend(outcome.notes);
            base.verified = Some(outcome.level_done);
            if let Some(msg) = outcome.failed {
                base.status = LotStatus::Failed;
                base.error = Some(msg.render(run.locale));
                base.error_msg = Some(msg);
                return Some(base); // no se sella: el guardián retira el `.part` y la carpeta creada
            }
        }
        // TOCTOU (P9): la carpeta no pudo cambiar de destino (un enlace repuntado) entre resolverla y escribir en ella.
        let parent = target.parent().unwrap_or_else(|| Path::new(""));
        let unchanged = pathsafe::resolve_for_write(parent).is_ok_and(|now| pathsafe::same_place(&now, parent));
        let moved = if unchanged { fs::rename(fs_long(&guard.part), fs_long(&target)) } else { Err(std::io::Error::other(Msg::new("engine.cmd.destChanged").render(run.locale))) };
        if let Err(e) = moved {
            let msg = if unchanged { crate::engine::classify::io_msg(&e) } else { Msg::new("engine.cmd.destChanged") };
            base.status = LotStatus::Failed;
            base.error = Some(msg.render(run.locale));
            base.error_msg = Some(msg);
            return Some(base); // el guardián, aún armado, retira el `.part` y la carpeta creada
        }
        guard.armed = false;
        base.file = target.file_name().map(|f| f.to_string_lossy().into_owned());
        base.bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
        base.output = Some(target.to_string_lossy().into_owned());
        run.sealed_now.insert(target);
        base.warning = warnings_text(&warnings, run.locale);
        base.warning_msgs = warnings;
        // Con hoja índice, las páginas del PDF real y el rango de cada documento cuentan con ella.
        base.pages += index_pages;
        base.index_pages = index_pages;
        for d in &mut base.docs {
            d.start_page += index_pages;
            d.end_page += index_pages;
        }
        Some(base)
    }
}

/// Dónde se escribe un lote según la plantilla: su carpeta y su archivo, y si el nombre se acortó para que la ruta quepa (P8).
struct LotTarget {
    folder: PathBuf,
    target: PathBuf,
    /// `(nombre completo, nombre real)` cuando se acortó.
    shortened: Option<(String, String)>,
}

/// Lotes del plan para `{total}` en los nombres: los de la petición, o los del plan original si es un reintento de lotes fallidos (P4),
/// para que el lote reintentado se llame igual que si nunca hubiera fallado.
pub fn plan_total(req: &MergeRequest) -> u32 {
    match &req.extras.retry {
        Some(r) if r.total_lots > 0 => r.total_lots,
        _ => req.lots.len() as u32,
    }
}

/// Carpeta y archivo de destino de un lote (o de su parte `part`) según la plantilla, la disposición y el reloj. Sin escribir nada.
fn lot_target(req: &MergeRequest, job: &LotJob, part: u32, total: u32, now: &chrono::DateTime<chrono::Local>) -> Result<LotTarget, Msg> {
    let pages: u32 = job.inputs.iter().map(MergeInput::selected_pages).sum();
    let est: u64 = job.inputs.iter().filter_map(|i| fs::metadata(&i.path).ok()).map(|m| m.len()).sum();
    let vars = NameVars {
        n: job.n,
        n_suffix: naming::part_suffix(part),
        total,
        pages,
        size: size_label(est),
        date: now.format("%Y-%m-%d").to_string(),
        time: now.format("%H-%M").to_string(),
        first: job.first.clone(),
        last: job.last.clone(),
        folder: job.folder.clone(),
    };
    let full = naming::render(&req.template, &vars).map_err(Msg::from_err)?;
    // La ruta del archivo de trabajo cabe en Windows o el lote no se une (P8): se acorta con un hash estable del nombre completo.
    let (base, was_shortened) = naming::fit_to_path(&req.dest, req.layout, &full, 0)?;
    let folder = match req.layout {
        Layout::Flat => req.dest.clone(),
        Layout::Subfolder => req.dest.join(&base),
    };
    let target = folder.join(format!("{base}.pdf"));
    Ok(LotTarget { folder, target, shortened: was_shortened.then_some((full, base)) })
}

/// Qué hacer con un lote frente al nombre que le toca.
enum Decision {
    Write(PathBuf),
    Skip,
}

/// Primer nombre libre «x (2).pdf», «x (3).pdf»… que ni existe en disco ni está en `taken` (lo que esta corrida ya reservó).
fn unique_among(p: &Path, taken: &HashSet<PathBuf>) -> PathBuf {
    let free = |c: &Path| !fs_long(c).exists() && !taken.contains(c);
    if free(p) {
        return p.to_path_buf();
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let dir = p.parent().unwrap_or_else(|| Path::new(""));
    (2..).map(|i| dir.join(format!("{stem} ({i}){ext}"))).find(|c| free(c)).expect("rango infinito")
}

/// Aplica la política de conflicto: lo que esta misma corrida ya escribió nunca se omite ni se pisa; un archivo previo se renombra,
/// se omite o se sobrescribe según `conflict`.
fn decide(conflict: Conflict, target: &Path, sealed: &HashSet<PathBuf>) -> Decision {
    if sealed.contains(target) {
        return Decision::Write(unique_among(target, sealed));
    }
    if fs_long(target).exists() {
        return match conflict {
            Conflict::Rename => Decision::Write(unique_among(target, sealed)),
            Conflict::Skip => Decision::Skip,
            Conflict::Overwrite => Decision::Write(target.to_path_buf()),
        };
    }
    Decision::Write(target.to_path_buf())
}

/// Operaciones sobre el sistema de archivos con rutas largas (prefijo `\\?\`, solo rutas ya validadas y absolutas).
fn fs_long(p: &Path) -> PathBuf {
    crate::originals::long(p)
}

/// Archivos que esta petición escribiría encima de otros ya existentes (política «sobrescribir»): el destino de cada lote y, con
/// límite de peso y re-corte, el de sus posibles partes extra (`b`, `c`…). Sin repetidos y en el orden de los lotes. No escribe nada.
/// Un nombre que repiten dos lotes de la misma corrida no cuenta dos veces: el segundo recibe un sufijo, no sobrescribe.
pub fn overwrite_targets(req: &MergeRequest, now: &chrono::DateTime<chrono::Local>) -> Result<Vec<PathBuf>, Msg> {
    let total = plan_total(req);
    let parts = if req.extras.rules.max_bytes.is_some() && req.extras.rules.recut_by_weight { 1 + MAX_RETRIES } else { 1 };
    let mut found: Vec<PathBuf> = Vec::new();
    for job in &req.lots {
        for part in 1..=parts {
            let target = lot_target(req, job, part, total, now)?.target;
            if fs_long(&target).is_file() && !found.contains(&target) {
                found.push(target);
            }
        }
    }
    Ok(found)
}

/// Une el lote (o una parte de él) a un `.part` con todos sus extras, sin sellarlo. Decide el conflicto de nombre,
/// crea la carpeta y mide el peso real si hay límite de peso.
fn attempt(job: &LotJob, part: u32, notes: &[Msg], run: &mut Run, step: &mut dyn FnMut(Ev)) -> Attempt {
    let (req, merger, now, locale) = (run.req, run.merger, run.now, run.locale);
    let pages: u32 = job.inputs.iter().map(MergeInput::selected_pages).sum();
    let docs = lot_docs(job);
    // La unión de un lote la hace `merge_lot`; `merger` sigue siendo el de los pasos accesorios (índice, marcadores, metadatos).
    let result = |status: LotStatus, error: Option<Msg>| LotResult {
        n: job.n,
        part,
        file: None,
        pages,
        bytes: 0,
        status,
        error: error.as_ref().map(|m| m.render(locale)),
        output: None,
        warning: None,
        error_msg: error,
        warning_msgs: Vec::new(),
        exceeds: req.extras.exceeds.contains(&job.n),
        index_pages: 0,
        recut: None,
        docs: docs.clone(),
        encrypted: false,
        verified: None,
        normalized: 0,
    };
    let fail = |msg: Msg| Attempt::Done(Box::new(result(LotStatus::Failed, Some(msg))));
    // Si un original cambió desde el análisis, el lote no se une: el recuento y el nombre serían falsos.
    if let Some(msg) = job.inputs.iter().find_map(changed_msg) {
        return fail(msg);
    }
    let planned = match lot_target(req, job, part, run.total, now) {
        Ok(t) => t,
        Err(msg) => return fail(msg),
    };
    // La carpeta de destino se resuelve aquí (P9): un enlace o una *junction* se sigue, se revalida que sea local y se escribe en el
    // canónico. Antes de renombrar se vuelve a comprobar (TOCTOU), ver `Staged::seal`.
    let folder = match pathsafe::resolve_for_write(&planned.folder) {
        Ok(f) => f,
        Err(msg) => return fail(msg),
    };
    let mut target = folder.join(planned.target.file_name().unwrap_or_default());
    match decide(req.conflict, &target, &run.sealed_now) {
        Decision::Write(p) => target = p,
        Decision::Skip => return Attempt::Done(Box::new(result(LotStatus::Skipped, None))),
    }
    // Espacio (P7): si este lote no cabe, se detiene limpiamente: ni este ni los siguientes escriben nada.
    if let Some(msg) = run.space_problem(job, &req.dest) {
        return fail(msg);
    }
    // La carpeta se crea ya decidido el conflicto, y si el lote falla y la creamos nosotros se retira.
    let created_folder = !fs_long(&folder).exists();
    if let Err(e) = fs::create_dir_all(fs_long(&folder)) {
        return fail(crate::engine::classify::io_msg(&e));
    }
    let part_path = PathBuf::from(format!("{}.part", target.display()));
    // Si el motor entra en pánico, o este intento se abandona, el guardián retira el `.part` y la carpeta que creamos.
    let guard = PartGuard { part: part_path.clone(), folder: created_folder.then(|| folder.clone()), armed: true };
    run.lock_retries = 0;
    let written = merge_lot(job, &part_path, run, step);
    let mut warnings: Vec<Msg> = notes.to_vec();
    if let Some((full, short)) = &planned.shortened {
        warnings.push(Msg::new("engine.naming.shortened").with("short", short).with("full", full));
    }
    if run.lock_retries > 0 && written.is_ok() {
        warnings.push(Msg::new("engine.merge.lockedRetried").with("count", run.lock_retries));
    }
    let mut index_pages = 0u32;
    // `w` son las páginas realmente escritas (qpdf las cuenta del archivo generado).
    match written {
        Ok(w) if w == pages => {
            // Tamaño de página (spec F): aquí solo se decide el tamaño (la hoja índice lo adopta); el cambio se hace tras marcadores y
            // metadatos (más abajo) para que los destinos `/XYZ` de los marcadores, ya escritos, se muevan con su página.
            let (mut normalized, mut plan) = (0u32, None);
            if let Some(spec) = &req.post.normalize {
                match merge_normalize::concrete(run, spec) {
                    Ok(p) => plan = Some(p),
                    Err(e) => {
                        if let Err(stop) = normalize_failed(e, run, &mut warnings) {
                            return stop.map_or(Attempt::Cancelled, fail);
                        }
                    }
                }
            }
            let sheet_size = plan.as_ref().map(|(_, size)| *size);
            // Hoja índice (spec §5.7): va primero, porque anteponerla reconstruye el PDF y descartaría los marcadores. Si
            // no se puede generar, el lote se sella sin ella y nada se desplaza.
            if req.extras.index_sheet {
                step(Ev::Phase("index"));
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let sheet = crate::indexsheet::IndexSheet { page: sheet_size, ..index_sheet(job, &lot_name, locale) };
                match merger.add_index(&part_path, &sheet) {
                    Ok(added) => index_pages = added,
                    Err(e) => warnings.push(Msg::new("engine.merge.noIndex").with("detail", e.msg().render(locale))),
                }
            }
            // Marcadores (spec §5.7): si no se pueden escribir, el lote se sella igualmente y se avisa.
            let mut bookmarks_written = false;
            if req.bookmarks {
                let (marks, notes) = lot_bookmarks(job, merger, index_pages);
                match merger.add_bookmarks(&part_path, &marks) {
                    Ok(()) => {
                        bookmarks_written = !marks.is_empty();
                        warnings.extend(notes);
                    }
                    Err(e) => warnings.push(Msg::new("engine.merge.noBookmarks").with("detail", e.msg().render(locale))),
                }
            }
            // Metadatos propios (spec §5.7), con el nombre definitivo del lote; si fallan, el lote se sella sin ellos.
            if req.extras.metadata {
                let lot_name = target.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let entries = [("ValiLote".to_owned(), lot_name), ("ValiFecha".to_owned(), now.format("%Y-%m-%d").to_string())];
                if let Err(e) = merger.set_metadata(&part_path, &entries) {
                    warnings.push(Msg::new("engine.merge.noMetadata").with("detail", e.msg().render(locale)));
                }
            }
            // Normalizar el tamaño (spec F): tras la hoja índice, los marcadores y los metadatos, y antes de cifrar. Si falla, el lote falla
            // salvo «mejor esfuerzo» (se sella sin normalizar y se avisa).
            if let Some((spec, _)) = &plan {
                match merger.normalize_pages(&part_path, spec, run.cancel) {
                    Ok(n) => normalized = n,
                    Err(e) => {
                        if let Err(stop) = normalize_failed(e, run, &mut warnings) {
                            return stop.map_or(Attempt::Cancelled, fail);
                        }
                    }
                }
            }
            // Cifrado de salida (spec D): el ÚLTIMO paso que reescribe el archivo (marcadores, hoja índice y metadatos usan
            // `--update-from-json`, que sobre un PDF cifrado exigiría la clave). Si falla, el lote falla: nunca se sella en claro un
            // lote destinado a ir cifrado. Ningún texto de error lleva la clave (el motor la redacta y aquí se vuelve a quitar).
            let mut encrypted = false;
            if let Some(spec) = &req.post.encrypt {
                step(Ev::Phase("encrypt"));
                let scrub = |text: String| secrets_removed(&text, spec);
                match merger.encrypt(&part_path, spec, run.cancel) {
                    Ok(()) => {}
                    Err(EngineError::Cancelled) => return Attempt::Cancelled,
                    Err(e) => return fail(Msg::new("engine.merge.encryptFailed").with("detail", scrub(e.msg().render(locale)))),
                }
                if let Err(e) = merger.verify_encrypted(&part_path, spec, pages + index_pages) {
                    return match e {
                        EngineError::Cancelled => Attempt::Cancelled,
                        e => fail(Msg::new("engine.merge.encryptVerifyFailed").with("detail", scrub(e.msg().render(locale)))),
                    };
                }
                encrypted = true;
            }
            // Peso real del archivo final, ya cifrado (solo con límite de peso: sin él no hay ninguna lectura de más).
            let written_bytes = if req.extras.rules.max_bytes.is_some() { fs::metadata(&part_path).map_or(0, |m| m.len()) } else { 0 };
            let mut base = result(LotStatus::Sealed, None);
            base.encrypted = encrypted;
            base.normalized = normalized;
            Attempt::Staged(Box::new(Staged { base, target, guard, warnings, index_pages, written_bytes, job: job.clone(), bookmarks: bookmarks_written }))
        }
        Ok(w) => fail(Msg::new("engine.merge.pageMismatch").with("expected", pages).with("written", w)),
        // Cancelado a mitad de lote: no es un fallo ni se informa; no queda nada a medias (el guardián limpia).
        Err(EngineError::Cancelled) => Attempt::Cancelled,
        Err(e) => fail(e.msg()),
    }
}

/// Un fallo al normalizar el tamaño: `Ok` si «mejor esfuerzo» lo convirtió en aviso (el lote se sella sin normalizar); `Err(None)` si la
/// persona canceló; `Err(Some(msg))` si el lote debe fallar (no se entrega sin normalizar en silencio: decisión F2).
fn normalize_failed(e: EngineError, run: &Run, warnings: &mut Vec<Msg>) -> Result<(), Option<Msg>> {
    if e == EngineError::Cancelled {
        return Err(None);
    }
    let msg = Msg::new("engine.merge.normalizeFailed").with("detail", e.msg().render(run.locale));
    if run.req.post.normalize_best_effort {
        warnings.push(msg);
        return Ok(());
    }
    Err(Some(msg))
}

impl Run<'_> {
    /// `Some(motivo)` si el lote no cabe en el disco de `folder` (o ya se detuvo la corrida por eso): comprobación previa a cada lote (P7).
    fn space_problem(&mut self, job: &LotJob, folder: &Path) -> Option<Msg> {
        if let Some(m) = &self.out_of_space {
            return Some(m.clone());
        }
        let needed = space::lot_needs(space::lot_bytes(job));
        let short = space::ensure_fits(self.opts.space.as_ref(), folder, needed).err()?;
        let msg = Msg::new("engine.space.notEnough").with("needed", space::human(short.needed, self.locale)).with("free", space::human(short.free, self.locale));
        self.out_of_space = Some(msg.clone());
        Some(msg)
    }
}

/// Espera `d` en trozos pequeños que comprueban `cancel`.
fn sleep_cancellable(d: Duration, cancel: &AtomicBool) {
    let mut left = d;
    while !left.is_zero() && !cancel.load(Ordering::SeqCst) {
        let slice = left.min(Duration::from_millis(25));
        std::thread::sleep(slice);
        left -= slice;
    }
}

/// Una llamada de unión al motor que se reintenta ×3 (150, 400 y 900 ms) si falla porque otro programa tiene un original abierto (P5).
/// Cualquier otro error, y la cancelación, vuelven de inmediato; el `.part` a medias se borra antes de cada reintento.
fn merge_retry(run: &mut Run, inputs: &[MergeInput], out: &Path) -> Result<u32, EngineError> {
    let (merger, cancel) = (run.merger, run.cancel);
    let mut tries = 0usize;
    loop {
        match merger.merge_cancellable(inputs, out, cancel) {
            Err(e) if e.is_lock() && tries < run.opts.backoff.len() && !cancel.load(Ordering::SeqCst) => {
                let _ = fs::remove_file(fs_long(out));
                sleep_cancellable(run.opts.backoff[tries], cancel);
                tries += 1;
                run.lock_retries += 1;
            }
            other => return other,
        }
    }
}

/// Une las entradas de un lote a `part_path`: de una sola vez (una llamada al motor) si caben en un tramo, o por tramos (P3).
fn merge_lot(job: &LotJob, part_path: &Path, run: &mut Run, step: &mut dyn FnMut(Ev)) -> Result<u32, EngineError> {
    let ranges = steps::chunk_inputs(&job.inputs, run.opts.step_pages, run.opts.step_bytes);
    if ranges.len() <= 1 {
        return merge_retry(run, &job.inputs, part_path);
    }
    merge_in_steps(job, &ranges, part_path, run, step)
}

/// Un fallo de un tramo, con su número; las contraseñas, los bloqueos y la cancelación pasan tal cual.
fn step_error(e: EngineError, k: usize, total: usize, l: Locale) -> EngineError {
    let wrapped = || crate::engine::Detail::Coded(Msg::new("engine.merge.stepFailed").with("n", k).with("total", total).with("detail", e.msg().render(l)));
    match &e {
        EngineError::Corrupt(_) => EngineError::Corrupt(wrapped()),
        EngineError::Io(_) if !e.is_lock() => EngineError::Io(wrapped()),
        EngineError::Timeout(_) => EngineError::Timeout(wrapped()),
        _ => e,
    }
}

/// Une el lote por tramos de documentos consecutivos a PDF intermedios junto al `.part` y los concatena. Entre tramo y tramo se
/// pausa o se cancela; los intermedios se borran siempre (también tras un fallo o un pánico). El resultado es el mismo que el de la unión directa.
fn merge_in_steps(job: &LotJob, ranges: &[std::ops::Range<usize>], part_path: &Path, run: &mut Run, step: &mut dyn FnMut(Ev)) -> Result<u32, EngineError> {
    let mut files = steps::StepFiles::default();
    let total_pages: u32 = job.inputs.iter().map(MergeInput::selected_pages).sum();
    let (total_docs, total_steps, locale) = (job.inputs.len() as u32, ranges.len(), run.locale);
    let name_of = |i: &MergeInput| i.path.file_name().map_or_else(|| i.path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let (mut staged, mut done_pages) = (Vec::with_capacity(total_steps), 0u32);
    for (k, r) in ranges.iter().enumerate() {
        steps::wait_if_paused(run.pause, run.cancel, |p| step(Ev::Paused(p)));
        if run.cancel.load(Ordering::SeqCst) {
            return Err(EngineError::Cancelled);
        }
        let chunk = &job.inputs[r.clone()];
        let expected: u32 = chunk.iter().map(MergeInput::selected_pages).sum();
        let tmp = steps::step_path(part_path, k + 1);
        files.track(tmp.clone());
        let written = merge_retry(run, chunk, &tmp).map_err(|e| step_error(e, k + 1, total_steps, locale))?;
        if written != expected {
            let why = Msg::new("engine.merge.pageMismatch").with("expected", expected).with("written", written).render(locale);
            return Err(EngineError::Corrupt(crate::engine::Detail::Coded(Msg::new("engine.merge.stepFailed").with("n", k + 1).with("total", total_steps).with("detail", why))));
        }
        staged.push(MergeInput::plain(tmp, None, written));
        done_pages += expected;
        let next = job.inputs.get(r.end).or_else(|| job.inputs.last()).map(name_of).unwrap_or_default();
        step(Ev::Doc { done_docs: r.end as u32, done_pages, total_docs, total_pages, next });
    }
    steps::wait_if_paused(run.pause, run.cancel, |p| step(Ev::Paused(p)));
    if run.cancel.load(Ordering::SeqCst) {
        return Err(EngineError::Cancelled);
    }
    merge_retry(run, &staged, part_path)
}

/// Dónde cortar un lote que pesó `real` bytes y debía pesar como mucho `limit`: cuántos documentos se quedan al
/// inicio (`1 ≤ keep < len`); el resto sale como lote nuevo. Determinista y sin E/S.
///
/// El cálculo usa la proporción real entre lo que pesó la unión y lo que sumaban los originales (marcadores, índice,
/// reescritura), con el margen de la holgura (mínimo 2 %); el 2.º reintento es un 3 % más conservador. Cuando el exceso
/// es pequeño sale justo el último documento; cuando es grande salen varios de una vez (menos uniones, que es lo caro).
pub fn choose_cut(sizes: &[u64], real: u64, limit: u64, slack_percent: u32, attempt_no: u32) -> usize {
    let len = sizes.len();
    if len <= 1 {
        return len;
    }
    let est: u64 = sizes.iter().sum();
    let ratio = if est == 0 { 1.0 } else { (real as f64 / est as f64).max(1.0) };
    let guard = if slack_percent > 0 { f64::from(slack_percent) / 100.0 } else { 0.02 };
    let target = limit as f64 * (1.0 - guard) * if attempt_no >= 2 { 0.97 } else { 1.0 };
    let (mut keep, mut acc) = (0usize, 0f64);
    for s in &sizes[..len - 1] {
        if (acc + *s as f64) * ratio > target {
            break;
        }
        acc += *s as f64;
        keep += 1;
    }
    keep.max(1)
}

/// Pesos relativos de los documentos para elegir el corte: su tamaño; si falta alguno, sus páginas (la proporción
/// real/estimado se calcula con el mismo criterio, así que cualquier medida coherente sirve).
fn cut_weights(job: &LotJob) -> Vec<u64> {
    let sizes: Vec<Option<u64>> = job.inputs.iter().map(|i| i.size.or_else(|| fs::metadata(&i.path).ok().map(|m| m.len()))).collect();
    if sizes.iter().all(|s| s.is_some_and(|v| v > 0)) {
        sizes.into_iter().flatten().collect()
    } else {
        job.inputs.iter().map(|i| u64::from(i.selected_pages().max(1))).collect()
    }
}

fn stem_of(i: &MergeInput) -> String {
    i.path.file_stem().map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}

/// Un lote con solo `inputs`, recalculando `first`/`last`.
fn sub_job(job: &LotJob, inputs: Vec<MergeInput>) -> LotJob {
    LotJob {
        n: job.n,
        first: inputs.first().map_or_else(|| job.first.clone(), stem_of),
        last: inputs.last().map_or_else(|| job.last.clone(), stem_of),
        folder: job.folder.clone(),
        inputs,
    }
}

/// Cómo terminó el sellado de un lote del plan.
struct LotOutcome {
    /// false = se canceló a mitad (lo ya sellado se conserva; lo que estaba en curso no se informa).
    complete: bool,
    /// Peso real del primer intento que superó el límite; `None` si el lote nunca se re-cortó.
    first_over: Option<u64>,
    /// Uniones extra hechas (cortes).
    cuts: u32,
}

/// Verifica y sella un intento y anuncia su desenlace. `false` = se canceló durante la verificación (no queda nada y no se informa).
fn seal_part(staged: Box<Staged>, extra: Vec<Msg>, run: &mut Run, step: &mut dyn FnMut(Ev)) -> bool {
    match staged.seal(run, step, extra) {
        Some(r) => {
            step(Ev::Part(Box::new(r)));
            true
        }
        None => false,
    }
}

/// Sella un lote del plan. Los documentos que desaparecieron o cambiaron desde el análisis se excluyen con un aviso (spec §13):
/// el resto del lote se une con sus páginas reales. Si no queda ninguno, el lote falla con el motivo del primero.
/// Con límite de peso, un lote cuyo PDF unido pesa más se divide y se vuelve a unir (hasta 2 reintentos por parte).
fn seal_lot(job: &LotJob, pre_notes: Vec<Msg>, run: &mut Run, step: &mut dyn FnMut(Ev)) -> LotOutcome {
    // `pre_notes` son los avisos de lo que ya se excluyó al verificar (P6); lo que cambió DESPUÉS de verificar se excluye aquí (doble guarda).
    let mut said: std::collections::HashSet<&Path> = std::collections::HashSet::new();
    let changed: Vec<Msg> = job.inputs.iter().filter_map(|i| changed_msg(i).filter(|_| said.insert(i.path.as_path()))).collect();
    let changed_inputs = job.inputs.iter().filter(|i| changed_msg(i).is_some()).count();
    let (first_job, mut notes) = if changed_inputs == 0 || changed_inputs == job.inputs.len() {
        (job.clone(), pre_notes)
    } else {
        let kept: Vec<MergeInput> = job.inputs.iter().filter(|i| changed_msg(i).is_none()).cloned().collect();
        let notes = pre_notes
            .into_iter()
            .chain(changed.into_iter().map(|m| Msg { code: m.code.replace("engine.changed.", "engine.excluded."), params: m.params }))
            .collect();
        (sub_job(job, kept), notes)
    };
    let limit = run.req.extras.rules.max_bytes;
    let slack = run.req.extras.rules.slack_percent;
    let recut_on = run.req.extras.rules.recut_by_weight;
    run.first_page = merge_normalize::fix_first_page(run.req.post.normalize.as_ref(), &first_job, run.merger);
    let mut queue: VecDeque<LotJob> = VecDeque::from([first_job]);
    let mut out = LotOutcome { complete: true, first_over: None, cuts: 0 };
    let mut part_no = 0u32;
    while let Some(mut cur) = queue.pop_front() {
        part_no += 1;
        let (mut budget, mut tries) = (MAX_RETRIES, 0u32);
        loop {
            if run.cancel.load(Ordering::SeqCst) && tries > 0 {
                out.complete = false;
                return out;
            }
            match attempt(&cur, part_no, &notes, run, step) {
                Attempt::Cancelled => {
                    out.complete = false;
                    return out;
                }
                Attempt::Done(r) => {
                    step(Ev::Part(r));
                    break;
                }
                Attempt::Staged(staged) => {
                    let over = limit.filter(|w| staged.written_bytes > *w);
                    let Some(max) = over else {
                        if !seal_part(staged, Vec::new(), run, step) {
                            out.complete = false;
                            return out;
                        }
                        break;
                    };
                    let real = staged.written_bytes;
                    let n_docs = cur.inputs.len();
                    let warn = |code: &str| Msg::new(code).with("real", real).with("max", max).with("attempts", tries);
                    if n_docs == 1 {
                        // Un documento no se parte: se sella con aviso (si el plan ya lo marcó «excede», no se duplica).
                        let extra = if run.req.extras.exceeds.contains(&cur.n) { Vec::new() } else { vec![warn("engine.recut.singleDoc")] };
                        if !seal_part(staged, extra, run, step) {
                            out.complete = false;
                            return out;
                        }
                        break;
                    }
                    if !recut_on {
                        if !seal_part(staged, vec![warn("engine.recut.off")], run, step) {
                            out.complete = false;
                            return out;
                        }
                        break;
                    }
                    if budget == 0 {
                        if !seal_part(staged, vec![warn("engine.recut.stillOver")], run, step) {
                            out.complete = false;
                            return out;
                        }
                        break;
                    }
                    if run.recut_left == 0 {
                        if !seal_part(staged, vec![warn("engine.recut.capped")], run, step) {
                            out.complete = false;
                            return out;
                        }
                        break;
                    }
                    // Re-cortar: se descarta este intento (el guardián borra el `.part` y la carpeta), la cola sale como
                    // lote nuevo y se vuelve a unir la cabeza recortada (siempre desde los originales, nunca desde intermedios).
                    out.first_over.get_or_insert(real);
                    let keep = choose_cut(&cut_weights(&cur), real, max, slack, tries + 1).clamp(1, n_docs - 1);
                    drop(staged);
                    let tail = sub_job(&cur, cur.inputs[keep..].to_vec());
                    cur = sub_job(&cur, cur.inputs[..keep].to_vec());
                    queue.push_front(tail);
                    run.recut_left -= 1;
                    budget -= 1;
                    tries += 1;
                    out.cuts += 1;
                    step(Ev::Cut);
                }
            }
        }
        // Los avisos de documentos excluidos pertenecen al lote, no a cada parte: van en la primera.
        notes.clear();
    }
    out
}

pub fn run_merge(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    on: &mut dyn FnMut(Progress),
) -> Vec<LotResult> {
    let mut results = Vec::new();
    run_merge_into(req, merger, cancel, &AtomicBool::new(false), on, chrono::Local::now(), &mut results);
    results
}

/// Como `run_merge`, con el reloj inyectado: `{fecha}` y `{hora}` valen lo mismo en todos los lotes.
pub fn run_merge_at(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
) -> Vec<LotResult> {
    let mut results = Vec::new();
    run_merge_into(req, merger, cancel, &AtomicBool::new(false), on, now, &mut results);
    results
}

/// Anota en las partes de un lote re-cortado cuántas son y cuánto pesó el primer intento.
fn mark_recut(parts: &mut [LotResult], outcome: &LotOutcome, limit: Option<u64>) {
    let (Some(first), Some(limit)) = (outcome.first_over, limit) else { return };
    let total = parts.len() as u32;
    for (i, r) in parts.iter_mut().enumerate() {
        r.recut = Some(RecutInfo { first_bytes: first, limit_bytes: limit, attempts: outcome.cuts, head: i == 0, parts: total });
    }
}

/// Resultado de verificar los documentos al empezar (P6): los lotes ya sin los documentos que cambiaron o desaparecieron desde el
/// análisis, el aviso de cada exclusión por lote y cuántos se dejaron fuera en total. Si un lote perdió TODOS sus documentos se deja
/// entero: fallará con el motivo del primero, como siempre.
struct Verified {
    jobs: Vec<LotJob>,
    notes: Vec<Vec<Msg>>,
    excluded: u32,
}

/// Fase «Analizar»: revalida cada documento contra lo que vio el análisis, con un evento de avance por documento (agrupados cada 16 para
/// no saturar el IPC). `None` si se cancela. Respeta la pausa entre documentos.
fn verify_documents(req: &MergeRequest, cancel: &AtomicBool, pause: &AtomicBool, tally: &mut Tally, on: &mut dyn FnMut(Progress)) -> Option<Verified> {
    let total = req.lots.iter().map(|l| l.inputs.len()).sum::<usize>() as u32;
    let mut done = 0u32;
    // Un original que cambió deja fuera TODAS sus piezas (modo dividir), pero se avisa una sola vez: `said` recuerda cuáles ya se dijeron.
    let mut said: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut verdicts: Vec<Vec<Option<(Msg, bool)>>> = Vec::with_capacity(req.lots.len());
    for lot in &req.lots {
        let mut v = Vec::with_capacity(lot.inputs.len());
        for input in &lot.inputs {
            steps::wait_if_paused(pause, cancel, |p| {
                tally.paused = p;
                on(tally.progress("analyze", 0));
            });
            if cancel.load(Ordering::SeqCst) {
                return None;
            }
            v.push(changed_msg(input).map(|m| (m, said.insert(input.path.clone()))));
            done += 1;
            if done == total || done.is_multiple_of(16) {
                let mut p = tally.progress("analyze", 0);
                p.pdfs_done = done;
                p.doc = Some(DocProgress {
                    name: input.path.file_name().map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
                    index: done,
                    total,
                    lot: lot.n,
                    fraction: if total == 0 { 1.0 } else { done as f32 / total as f32 },
                });
                on(p);
            }
        }
        verdicts.push(v);
    }
    let mut out = Verified { jobs: Vec::with_capacity(req.lots.len()), notes: Vec::with_capacity(req.lots.len()), excluded: 0 };
    for (lot, v) in req.lots.iter().zip(verdicts) {
        let bad = v.iter().flatten().count();
        out.excluded += bad as u32;
        if bad == 0 || bad == lot.inputs.len() {
            out.jobs.push(lot.clone());
            out.notes.push(Vec::new());
            continue;
        }
        let kept: Vec<MergeInput> = lot.inputs.iter().zip(&v).filter(|(_, m)| m.is_none()).map(|(i, _)| i.clone()).collect();
        out.notes.push(v.into_iter().flatten().filter(|(_, first)| *first).map(|(m, _)| Msg { code: m.code.replace("engine.changed.", "engine.excluded."), params: m.params }).collect());
        out.jobs.push(sub_job(lot, kept));
    }
    Some(out)
}

/// Lo que la fase «Agrupar» fija antes de unir nada: el nombre final de cada lote y los lotes que ya se sabe que no se pueden escribir.
struct Grouped {
    /// Nombre final (sin extensión) de cada lote, con acortado y conflictos resueltos como los resolverá `attempt`.
    names: HashMap<u32, String>,
    /// Lotes cuyo nombre no se puede resolver (plantilla que falla en ese lote, carpeta de destino demasiado larga): su motivo.
    failed: Vec<(usize, Msg)>,
}

/// Fase «Agrupar»: resuelve de antemano el nombre de salida de todos los lotes (plantilla, ruta larga, conflictos y colisiones entre lotes)
/// sin tocar el disco. No reordena ni vuelve a cortar: el reparto que revisó la persona ya está fijado en `plan_lots`.
fn group_lots(req: &MergeRequest, jobs: &[LotJob], total: u32, now: &chrono::DateTime<chrono::Local>) -> Grouped {
    let mut g = Grouped { names: HashMap::new(), failed: Vec::new() };
    let mut taken: HashSet<PathBuf> = HashSet::new();
    for (k, job) in jobs.iter().enumerate() {
        match lot_target(req, job, 1, total, now) {
            Err(msg) => g.failed.push((k, msg)),
            Ok(t) => {
                let decided = match decide(req.conflict, &t.target, &taken) {
                    Decision::Write(p) => {
                        taken.insert(p.clone());
                        p
                    }
                    Decision::Skip => t.target.clone(),
                };
                g.names.insert(job.n, decided.file_stem().map_or_else(String::new, |s| s.to_string_lossy().into_owned()));
            }
        }
    }
    g
}

/// El resultado de un lote que no se puede escribir y ya se sabe antes de empezarlo.
fn failed_before_start(job: &LotJob, msg: Msg, req: &MergeRequest, locale: Locale) -> LotResult {
    LotResult {
        n: job.n,
        part: 1,
        file: None,
        pages: job.inputs.iter().map(MergeInput::selected_pages).sum(),
        bytes: 0,
        status: LotStatus::Failed,
        error: Some(msg.render(locale)),
        output: None,
        warning: None,
        error_msg: Some(msg),
        warning_msgs: Vec::new(),
        exceeds: req.extras.exceeds.contains(&job.n),
        index_pages: 0,
        recut: None,
        docs: lot_docs(job),
        encrypted: false,
        verified: None,
        normalized: 0,
    }
}

/// Deja cada resultado en `results` según se produce: si el motor entra en pánico, quien llama
/// conserva los lotes que ya estaban sellados en disco. Devuelve `true` si se trataron todos los lotes del plan
/// (`false` si una cancelación cortó la corrida).
pub fn run_merge_into(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
    results: &mut Vec<LotResult>,
) -> bool {
    run_merge_opts(req, merger, cancel, pause, on, now, results, &RunOpts::standard())
}

/// Como `run_merge_into`, con los ajustes inyectados (reintentos, espacio libre, topes de tramo).
#[allow(clippy::too_many_arguments)]
pub fn run_merge_opts(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
    results: &mut Vec<LotResult>,
    opts: &RunOpts,
) -> bool {
    let complete = run_phases(req, merger, cancel, pause, on, now, results, opts);
    // Los lotes que fallaron antes de empezar se informaron al agrupar: se devuelven a su sitio por número de lote (orden estable).
    results.sort_by_key(|r| r.n);
    complete
}

#[allow(clippy::too_many_arguments)]
fn run_phases(
    req: &MergeRequest,
    merger: &dyn PdfMerger,
    cancel: &AtomicBool,
    pause: &AtomicBool,
    on: &mut dyn FnMut(Progress),
    now: chrono::DateTime<chrono::Local>,
    results: &mut Vec<LotResult>,
    opts: &RunOpts,
) -> bool {
    let mut tally = Tally::new(req.lots.len() as u32, req.lots.iter().flat_map(|l| l.inputs.iter()).map(MergeInput::selected_pages).sum(), req.run_id.clone());
    let locale = Locale::parse(&req.extras.locale);
    // Intermedios huérfanos de una corrida que murió: contienen el contenido ya descifrado de orígenes cifrados.
    steps::remove_orphans(&req.dest, Duration::from_secs(3600));

    // Analizar: se comprueba de nuevo cada documento contra lo que se analizó (el plan puede llevar minutos esperando).
    on(tally.progress("analyze", 0));
    let Some(verified) = verify_documents(req, cancel, pause, &mut tally, on) else { return false };
    tally.excluded = verified.excluded;
    // Los totales de la barra son los reales: sin lo excluido.
    tally.all_pages = verified.jobs.iter().flat_map(|l| l.inputs.iter()).map(MergeInput::selected_pages).sum();

    // Agrupar: los nombres de salida de todos los lotes se fijan ya, y lo que no se puede escribir se sabe antes de crear nada.
    on(tally.progress("group", 0));
    let grouped = group_lots(req, &verified.jobs, plan_total(req), &now);
    for job in &verified.jobs {
        tally.lot_name = grouped.names.get(&job.n).cloned();
        on(tally.progress("group", job.n));
    }
    tally.lot_name = None;
    let mut unwritable: HashSet<usize> = HashSet::new();
    for (k, msg) in grouped.failed {
        let job = &verified.jobs[k];
        unwritable.insert(k);
        let r = failed_before_start(job, msg, req, locale);
        tally.pdfs_done += req.lots[k].inputs.len() as u32;
        tally.pages_done += job.inputs.iter().map(MergeInput::selected_pages).sum::<u32>();
        tally.outcomes.push(LotMark { n: r.n, status: r.status, part: r.part });
        on(tally.progress("seal", job.n));
        results.push(r);
    }

    let mut run = Run {
        req,
        merger,
        now: &now,
        cancel,
        pause,
        opts,
        lock_retries: 0,
        out_of_space: None,
        locale,
        total: plan_total(req),
        // Archivos sellados por esta corrida: un lote posterior no los trata como «ya existentes».
        sealed_now: HashSet::new(),
        recut_left: 2 * tally.total,
        first_page: None,
    };
    for (k, job) in verified.jobs.iter().enumerate() {
        if unwritable.contains(&k) {
            continue;
        }
        // La pausa se respeta entre lotes (y entre tramos, dentro de `merge_in_steps`); cancelar la interrumpe.
        steps::wait_if_paused(pause, cancel, |p| {
            tally.paused = p;
            on(tally.progress("merge", job.n));
        });
        if cancel.load(Ordering::SeqCst) {
            return false;
        }
        tally.lot_name = grouped.names.get(&job.n).cloned();
        tally.doc = job.inputs.first().map(|i| DocProgress {
            name: i.path.file_name().map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
            index: 1,
            total: job.inputs.len() as u32,
            lot: job.n,
            fraction: 0.0,
        });
        on(tally.progress("merge", job.n));
        let (pdfs_before, pages_before) = (tally.pdfs_done, tally.pages_done);
        let first_of_lot = results.len();
        // Lo ya sellado de este lote (varias partes si se re-corta): el avance nunca retrocede.
        let mut sealed_in_lot = (0u32, 0u32);
        let outcome = seal_lot(job, verified.notes[k].clone(), &mut run, &mut |ev| match ev {
            Ev::Phase(phase) => on(tally.progress(phase, job.n)),
            Ev::Cut => {
                tally.extra += 1;
                on(tally.progress("recut", job.n));
            }
            Ev::Doc { done_docs, done_pages, total_docs, total_pages, next } => {
                tally.pdfs_done = tally.pdfs_done.max(pdfs_before + done_docs);
                tally.pages_done = tally.pages_done.max(pages_before + done_pages);
                tally.doc = Some(DocProgress {
                    name: next,
                    index: (done_docs + 1).min(total_docs),
                    total: total_docs,
                    lot: job.n,
                    fraction: if total_pages == 0 { 1.0 } else { done_pages as f32 / total_pages as f32 },
                });
                on(tally.progress("merge", job.n));
            }
            Ev::Paused(p) => {
                tally.paused = p;
                on(tally.progress("merge", job.n));
            }
            Ev::Part(r) => {
                tally.sealed += u32::from(r.status == LotStatus::Sealed);
                sealed_in_lot.0 += r.docs.len() as u32;
                sealed_in_lot.1 += r.docs.iter().map(|d| d.pages).sum::<u32>();
                tally.pdfs_done = tally.pdfs_done.max(pdfs_before + sealed_in_lot.0);
                tally.pages_done = tally.pages_done.max(pages_before + sealed_in_lot.1);
                tally.outcomes.push(LotMark { n: r.n, status: r.status, part: r.part });
                tally.doc = None;
                on(tally.progress("seal", job.n));
                results.push(*r);
            }
        });
        tally.doc = None;
        mark_recut(&mut results[first_of_lot..], &outcome, req.extras.rules.max_bytes);
        if !outcome.complete {
            return false;
        }
        // El lote del plan cuenta completo (también los documentos excluidos por haber cambiado).
        tally.pdfs_done = pdfs_before + req.lots[k].inputs.len() as u32;
        tally.pages_done = pages_before + job.inputs.iter().map(MergeInput::selected_pages).sum::<u32>();
    }
    true
}

#[cfg(test)]
#[path = "merge_retry_tests.rs"]
mod retry_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::FakeMerger;
    use tempfile::tempdir;

    fn job(n: u32, pages: &[u32]) -> LotJob {
        LotJob {
            n,
            inputs: pages
                .iter()
                .enumerate()
                .map(|(i, p)| MergeInput { path: format!("d{n}_{i}.pdf").into(), password: None, pages: *p, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() })
                .collect(),
            first: format!("d{n}_0"),
            last: format!("d{n}_end"),
            folder: String::new(),
        }
    }

    fn req(dest: &Path, lots: Vec<LotJob>, layout: Layout, conflict: Conflict) -> MergeRequest {
        MergeRequest {
            lots,
            dest: dest.to_path_buf(),
            template: "Lote_{n:3}_p{paginas}".into(),
            layout,
            conflict,
            originals: OriginalsMode::Keep,
            originals_dir: String::new(),
            bookmarks: false,
            run_id: None,
            post: Default::default(),
            extras: Default::default(),
        }
    }

    fn run(r: &MergeRequest, m: &dyn PdfMerger, cancel: &AtomicBool) -> (Vec<LotResult>, Vec<Progress>) {
        let mut events = Vec::new();
        let res = run_merge(r, m, cancel, &mut |p| events.push(p));
        (res, events)
    }

    #[test]
    fn seals_each_lot_flat_without_leaving_part_files() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[10, 5]), job(2, &[7])], Layout::Flat, Conflict::Rename);
        let (res, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res.len(), 2);
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed));
        assert!(t.path().join("Lote_001_p15.pdf").exists());
        assert!(t.path().join("Lote_002_p7.pdf").exists());
        assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".part")));
        let last = ev.last().unwrap();
        assert_eq!((last.lots_sealed, last.pdfs_done, last.pages_done), (2, 3, 22));
        assert!((last.pct - 1.0).abs() < 1e-9);
    }

    #[test]
    fn subfolder_layout_puts_each_lot_in_its_folder() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Subfolder, Conflict::Rename);
        run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(t.path().join("Lote_001_p3").join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn rename_conflict_adds_a_suffix() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(t.path().join("Lote_001_p3 (2).pdf").exists());
        assert_eq!(fs::read(t.path().join("Lote_001_p3.pdf")).unwrap(), b"viejo");
        assert_eq!(res[0].file.as_deref(), Some("Lote_001_p3 (2).pdf"));
    }

    #[test]
    fn skip_conflict_leaves_the_existing_file() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Skip);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Skipped);
        assert_eq!(fs::read(t.path().join("Lote_001_p3.pdf")).unwrap(), b"viejo");
    }

    #[test]
    fn overwrite_conflict_replaces_the_file() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Overwrite);
        run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(crate::scan::is_pdf(&t.path().join("Lote_001_p3.pdf")));
    }

    struct Failing;
    impl PdfMerger for Failing {
        fn merge(&self, _i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            fs::write(o, b"basura").unwrap();
            Err(EngineError::Corrupt("roto".into()))
        }
    }

    #[test]
    fn a_failing_lot_is_reported_cleaned_up_and_does_not_stop_the_rest() {
        struct FailFirst(std::sync::atomic::AtomicU32);
        impl PdfMerger for FailFirst {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                    Failing.merge(i, o)
                } else {
                    FakeMerger.merge(i, o)
                }
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FailFirst(Default::default()), &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(res[0].error.as_ref().unwrap().contains("roto"));
        assert_eq!(res[1].status, LotStatus::Sealed);
        assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".part")));
    }

    #[test]
    fn page_count_mismatch_fails_the_lot() {
        struct Short;
        impl PdfMerger for Short {
            fn merge(&self, _i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                fs::write(o, b"%PDF-1.7").unwrap();
                Ok(1)
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &Short, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(!t.path().join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn cancel_keeps_sealed_lots_and_stops() {
        struct CancelAfterFirst<'a>(&'a AtomicBool);
        impl PdfMerger for CancelAfterFirst<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                let r = FakeMerger.merge(i, o);
                self.0.store(true, Ordering::SeqCst);
                r
            }
        }
        let t = tempdir().unwrap();
        let cancel = AtomicBool::new(false);
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &CancelAfterFirst(&cancel), &cancel);
        assert_eq!(res.len(), 1);
        assert!(t.path().join("Lote_001_p3.pdf").exists());
        assert!(!t.path().join("Lote_002_p4.pdf").exists());
    }

    #[test]
    fn all_lots_of_a_run_share_the_same_timestamp() {
        use chrono::TimeZone;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.template = "L{n}_{fecha}_{hora}".into();
        let now = chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap();
        let res = run_merge_at(&r, &FakeMerger, &AtomicBool::new(false), &mut |_| {}, now);
        assert_eq!(res[0].file.as_deref(), Some("L1_2026-12-08_09-05.pdf"));
        assert_eq!(res[1].file.as_deref(), Some("L2_2026-12-08_09-05.pdf"));
    }

    /// Merger que cuenta cuántas veces se invoca.
    struct Counting(std::sync::atomic::AtomicU32);
    impl PdfMerger for Counting {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            FakeMerger.merge(i, o)
        }
    }

    fn mtime(p: &Path) -> i64 {
        fs::metadata(p).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64
    }

    /// Lote de un documento real, con el tamaño y la fecha que vio el análisis.
    fn analyzed_job(dir: &Path, content: &[u8]) -> (LotJob, PathBuf) {
        let p = dir.join("a.pdf");
        fs::write(&p, content).unwrap();
        let input = MergeInput {
            path: p.clone(),
            password: None,
            pages: 3,
            size: Some(fs::metadata(&p).unwrap().len()),
            modified: Some(mtime(&p)), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
        (LotJob { n: 1, inputs: vec![input], first: "a".into(), last: "a".into(), folder: String::new() }, p)
    }

    fn run_one(t: &Path, job: LotJob, m: &dyn PdfMerger) -> LotResult {
        let r = req(&t.join("out"), vec![job], Layout::Flat, Conflict::Rename);
        run(&r, m, &AtomicBool::new(false)).0.remove(0)
    }

    #[test]
    fn a_lot_cancelled_mid_run_leaves_nothing_and_is_not_reported() {
        struct CancelsMidLot;
        impl PdfMerger for CancelsMidLot {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.merge_cancellable(i, o, &AtomicBool::new(false))
            }
            fn merge_cancellable(&self, _i: &[MergeInput], o: &Path, _c: &AtomicBool) -> Result<u32, EngineError> {
                fs::write(o, b"a medias").unwrap();
                Err(EngineError::Cancelled)
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Subfolder, Conflict::Rename);
        let (res, _) = run(&r, &CancelsMidLot, &AtomicBool::new(false));
        assert!(res.is_empty(), "un lote cancelado no se informa ni se cuenta como fallo: {res:?}");
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "no debe quedar ni .part ni carpeta");
    }

    #[test]
    fn the_folder_of_the_first_document_names_the_lot() {
        let t = tempdir().unwrap();
        let mut j = job(1, &[3]);
        j.folder = "Clientes".into();
        let mut r = req(t.path(), vec![j], Layout::Flat, Conflict::Rename);
        r.template = "{carpeta}_{n}".into();
        let res = run(&r, &FakeMerger, &AtomicBool::new(false)).0.remove(0);
        assert_eq!(res.file.as_deref(), Some("Clientes_1.pdf"), "{res:?}");
    }

    #[test]
    fn a_request_without_folder_still_deserializes() {
        let j: LotJob = serde_json::from_str(r#"{"n":1,"inputs":[],"first":"a","last":"b"}"#).unwrap();
        assert_eq!(j.folder, "");
    }

    fn run_with_pause(t: &Path, pause: &AtomicBool, cancel: &AtomicBool) -> Vec<LotResult> {
        let r = req(t, vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let mut results = Vec::new();
        run_merge_into(&r, &FakeMerger, cancel, pause, &mut |_| {}, chrono::Local::now(), &mut results);
        results
    }

    #[test]
    fn a_paused_run_waits_between_lots_and_resumes() {
        let t = tempdir().unwrap();
        let (pause, cancel) = (AtomicBool::new(true), AtomicBool::new(false));
        std::thread::scope(|s| {
            let h = s.spawn(|| run_with_pause(t.path(), &pause, &cancel));
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "en pausa no se sella ningún lote");
            pause.store(false, Ordering::SeqCst);
            assert_eq!(h.join().unwrap().len(), 2);
        });
    }

    #[test]
    fn cancelling_while_paused_ends_the_run_without_more_lots() {
        let t = tempdir().unwrap();
        let (pause, cancel) = (AtomicBool::new(true), AtomicBool::new(false));
        std::thread::scope(|s| {
            let h = s.spawn(|| run_with_pause(t.path(), &pause, &cancel));
            std::thread::sleep(std::time::Duration::from_millis(200));
            cancel.store(true, Ordering::SeqCst);
            assert!(h.join().unwrap().is_empty());
        });
    }

    #[test]
    fn an_unchanged_document_merges() {
        let t = tempdir().unwrap();
        let (job, _) = analyzed_job(t.path(), b"%PDF-1.4 original");
        let m = Counting(Default::default());
        assert_eq!(run_one(t.path(), job, &m).status, LotStatus::Sealed);
        assert_eq!(m.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_document_that_changed_size_fails_the_lot_before_merging() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        fs::write(&p, b"%PDF-1.4 otro contenido mas largo").unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf") && e.contains("cambió")), "{r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 0, "no debe llegar a unir");
        assert!(!t.path().join("out").exists() || fs::read_dir(t.path().join("out")).unwrap().count() == 0);
    }

    #[test]
    fn a_document_modified_with_the_same_size_fails_the_lot() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        fs::File::options().write(true).open(&p).unwrap().set_modified(later).unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Failed, "{r:?}");
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
    }

    #[test]
    fn a_document_that_disappeared_fails_the_lot_with_its_name() {
        let t = tempdir().unwrap();
        let (job, p) = analyzed_job(t.path(), b"%PDF-1.4 original");
        fs::remove_file(&p).unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
    }

    /// Lote de dos documentos reales analizados: `a.pdf` (3 págs.) y `b.pdf` (3 págs.), con su tamaño y fecha.
    fn two_analyzed(dir: &Path) -> (LotJob, PathBuf, PathBuf) {
        let (mut job, a) = analyzed_job(dir, b"%PDF-1.4 uno");
        let b = dir.join("b.pdf");
        fs::write(&b, b"%PDF-1.4 dos").unwrap();
        let mut second = job.inputs[0].clone();
        second.path = b.clone();
        second.size = Some(fs::metadata(&b).unwrap().len());
        second.modified = Some(mtime(&b));
        job.inputs.push(second);
        job.last = "b".into();
        (job, a, b)
    }

    #[test]
    fn a_vanished_document_is_excluded_and_the_rest_of_the_lot_is_sealed_with_a_notice() {
        let t = tempdir().unwrap();
        let (job, _a, b) = two_analyzed(t.path());
        fs::remove_file(&b).unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert_eq!(r.pages, 3, "solo cuenta el documento que sí se unió");
        assert_eq!(r.docs.len(), 1, "el excluido no figura entre los unidos");
        assert!(r.docs[0].path.ends_with("a.pdf"));
        assert!(r.warning.as_deref().is_some_and(|w| w.contains("b.pdf") && w.contains("ya no está")), "{r:?}");
        assert!(r.file.as_deref().is_some_and(|f| f.contains("p3")), "el nombre lleva las páginas reales: {r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_document_that_changed_is_excluded_from_a_multi_document_lot() {
        let t = tempdir().unwrap();
        let (job, a, _b) = two_analyzed(t.path());
        fs::write(&a, b"%PDF-1.4 uno pero mucho mas largo").unwrap();
        let r = run_one(t.path(), job, &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert_eq!(r.docs.len(), 1);
        assert!(r.docs[0].path.ends_with("b.pdf"));
        assert!(r.warning.as_deref().is_some_and(|w| w.contains("a.pdf") && w.contains("cambió")), "{r:?}");
    }

    #[test]
    fn a_lot_whose_documents_all_vanished_fails_naming_the_first() {
        let t = tempdir().unwrap();
        let (job, a, b) = two_analyzed(t.path());
        fs::remove_file(&a).unwrap();
        fs::remove_file(&b).unwrap();
        let m = Counting(Default::default());
        let r = run_one(t.path(), job, &m);
        assert_eq!(r.status, LotStatus::Failed);
        assert!(r.error.as_deref().is_some_and(|e| e.contains("a.pdf")), "{r:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn documents_without_expected_metadata_are_not_checked() {
        // Compatibilidad: una petición que no trae tamaño ni fecha no se revalida (y no existe el archivo).
        let t = tempdir().unwrap();
        let r = run_one(t.path(), job(1, &[3]), &Counting(Default::default()));
        assert_eq!(r.status, LotStatus::Sealed);
    }

    #[test]
    fn skip_only_skips_files_that_existed_before_the_run() {
        // Sin {n} en la plantilla los lotes 2.. caen en el mismo nombre que el 1.º, recién escrito
        // por esta corrida: no son «ya existentes», deben conservarse con sufijo.
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Skip);
        r.template = "Union".into();
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed), "{res:?}");
        let mut names: Vec<String> = fs::read_dir(t.path()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, vec!["Union (2).pdf", "Union (3).pdf", "Union.pdf"]);
    }

    #[test]
    fn overwrite_never_replaces_a_lot_sealed_by_the_same_run() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Union.pdf"), b"viejo").unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Overwrite);
        r.template = "Union".into();
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed), "{res:?}");
        // El preexistente se sobrescribe una vez (lote 1); el lote 2 no pisa al 1.
        assert_eq!(fs::read_to_string(t.path().join("Union.pdf")).unwrap(), "%PDF-1.7 fake 3");
        assert_eq!(fs::read_to_string(t.path().join("Union (2).pdf")).unwrap(), "%PDF-1.7 fake 4");
    }

    #[test]
    fn a_failed_or_skipped_lot_leaves_no_empty_subfolder() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Subfolder, Conflict::Rename);
        let (res, _) = run(&r, &Failing, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "quedó una carpeta vacía");
    }


    /// Merger que anota qué marcadores se le piden y sobre qué archivo.
    #[derive(Default)]
    struct Marking {
        calls: std::sync::Mutex<Vec<(String, bool, Vec<crate::engine::Bookmark>)>>,
        fail: bool,
    }
    impl PdfMerger for Marking {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn add_bookmarks(&self, pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.calls.lock().unwrap().push((pdf.to_string_lossy().into_owned(), pdf.exists(), marks.to_vec()));
            if self.fail {
                Err(EngineError::Corrupt("qpdf no pudo".into()))
            } else {
                Ok(())
            }
        }
    }

    fn named_job(n: u32, docs: &[(&str, u32)]) -> LotJob {
        LotJob {
            n,
            inputs: docs.iter().map(|(name, p)| MergeInput { path: format!("C:/x/{name}").into(), password: None, pages: *p, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }).collect(),
            first: String::new(),
            last: String::new(),
            folder: String::new(),
        }
    }

    #[test]
    fn bookmarks_option_asks_one_mark_per_document_at_its_first_page() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("Factura ñ 1.pdf", 2), ("b.PDF", 3), ("c.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let m = Marking::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        let calls = m.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        let (path, existed, marks) = &calls[0];
        assert!(path.ends_with(".pdf.part") && *existed, "se escribe sobre el .part, antes de sellar: {path}");
        let got: Vec<(&str, u32)> = marks.iter().map(|b| (b.title.as_str(), b.page)).collect();
        assert_eq!(got, vec![("Factura ñ 1", 1), ("b", 3), ("c", 6)]);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
    }

    #[test]
    fn without_the_option_no_bookmarks_are_requested() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let m = Marking::default();
        run(&r, &m, &AtomicBool::new(false));
        assert!(m.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn a_bookmark_failure_still_seals_the_lot_but_warns_honestly() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let m = Marking { fail: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert!(res[0].warning.as_deref().is_some_and(|w| w.contains("marcadores") && w.contains("qpdf no pudo")), "{:?}", res[0].warning);
        assert!(t.path().join("Lote_001_p3.pdf").exists());
    }

    type MetaCall = (bool, Vec<(String, String)>);
    /// Merger con marcadores de origen y metadatos configurables, que anota lo que se le pide.
    #[derive(Default)]
    struct Rich {
        /// Nombre del archivo de origen -> sus marcadores (o el error al leerlos).
        outlines: std::collections::HashMap<String, Result<Vec<crate::engine::Bookmark>, String>>,
        marks: std::sync::Mutex<Vec<Vec<crate::engine::Bookmark>>>,
        meta: std::sync::Mutex<Vec<MetaCall>>,
        meta_fails: bool,
    }
    impl PdfMerger for Rich {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn add_bookmarks(&self, _pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.marks.lock().unwrap().push(marks.to_vec());
            Ok(())
        }
        fn source_outline(&self, input: &MergeInput) -> Result<Vec<crate::engine::Bookmark>, EngineError> {
            let name = input.path.file_name().unwrap().to_string_lossy().into_owned();
            match self.outlines.get(&name) {
                Some(Ok(v)) => Ok(v.clone()),
                Some(Err(e)) => Err(EngineError::Corrupt(e.clone().into())),
                None => Ok(Vec::new()),
            }
        }
        fn set_metadata(&self, pdf: &Path, entries: &[(String, String)]) -> Result<(), EngineError> {
            self.meta.lock().unwrap().push((pdf.exists(), entries.to_vec()));
            if self.meta_fails {
                Err(EngineError::Corrupt("qpdf no pudo escribir".into()))
            } else {
                Ok(())
            }
        }
    }

    #[test]
    fn the_original_outline_of_each_document_is_nested_under_its_bookmark_with_pages_shifted_into_the_lot() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("b.pdf", 3), ("c.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let mut chapter = Bookmark::at("Capítulo 1", 2);
        chapter.open = true;
        chapter.kids = vec![Bookmark::at("Sección 1.1", 3), Bookmark::at("Fuera de rango", 9), Bookmark::at("Sin destino", 0)];
        let mut rich = Rich::default();
        rich.outlines.insert("b.pdf".into(), Ok(vec![Bookmark::at("Inicio", 1), chapter]));
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].warning, None);
        let marks = rich.marks.lock().unwrap();
        let top: Vec<(&str, u32, usize)> = marks[0].iter().map(|b| (b.title.as_str(), b.page, b.kids.len())).collect();
        assert_eq!(top, vec![("a", 1, 0), ("b", 4, 2), ("c", 7, 0)], "un marcador por documento; solo b trae los suyos");
        // b empieza en la página 4 del lote: su página 1 es la 4 y su página 2 es la 5.
        let kids = &marks[0][1].kids;
        assert_eq!((kids[0].title.as_str(), kids[0].page), ("Inicio", 4));
        assert_eq!((kids[1].title.as_str(), kids[1].page, kids[1].open), ("Capítulo 1", 5, true));
        let grand: Vec<(&str, u32)> = kids[1].kids.iter().map(|k| (k.title.as_str(), k.page)).collect();
        assert_eq!(grand, vec![("Sección 1.1", 6)].into_iter().chain([("Fuera de rango", 0), ("Sin destino", 0)]).collect::<Vec<_>>());
    }

    #[test]
    fn a_source_outline_that_cannot_be_read_only_costs_that_documents_nesting_and_warns() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 1), ("b.pdf", 1)])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        let mut rich = Rich::default();
        rich.outlines.insert("a.pdf".into(), Err("estructura ilegible".into()));
        rich.outlines.insert("b.pdf".into(), Ok(vec![Bookmark::at("Uno", 1)]));
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("a.pdf") && w.contains("estructura ilegible") && w.contains("marcadores"), "{w}");
        let marks = rich.marks.lock().unwrap();
        assert_eq!(marks[0].len(), 2, "los marcadores por documento se escriben igualmente");
        assert!(marks[0][0].kids.is_empty());
        assert_eq!(marks[0][1].kids.len(), 1, "los demás documentos sí conservan los suyos");
    }

    #[test]
    fn source_outlines_are_not_read_when_bookmarks_are_off() {
        use crate::engine::Bookmark;
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 1)])], Layout::Flat, Conflict::Rename);
        let mut rich = Rich::default();
        rich.outlines.insert("a.pdf".into(), Ok(vec![Bookmark::at("Uno", 1)]));
        run(&r, &rich, &AtomicBool::new(false));
        assert!(rich.marks.lock().unwrap().is_empty());
    }

    #[test]
    fn metadata_option_writes_the_lot_name_and_date_on_the_part_file() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich::default();
        use chrono::TimeZone;
        let now = chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap();
        let res = run_merge_at(&r, &rich, &AtomicBool::new(false), &mut |_| {}, now);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
        let meta = rich.meta.lock().unwrap();
        assert_eq!(meta.len(), 1);
        assert!(meta[0].0, "se escribe sobre el .part, antes de sellar");
        assert_eq!(meta[0].1, vec![("ValiLote".to_string(), "Lote_001_p3".to_string()), ("ValiFecha".to_string(), "2026-12-08".to_string())]);
    }

    #[test]
    fn the_metadata_carries_the_final_name_when_the_file_had_to_be_renamed() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich::default();
        run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(rich.meta.lock().unwrap()[0].1[0], ("ValiLote".to_string(), "Lote_001_p3 (2)".to_string()));
    }

    #[test]
    fn without_the_option_no_metadata_is_written() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let rich = Rich::default();
        run(&r, &rich, &AtomicBool::new(false));
        assert!(rich.meta.lock().unwrap().is_empty());
    }

    #[test]
    fn a_metadata_failure_still_seals_the_lot_and_says_so_next_to_any_bookmark_warning() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        let rich = Rich { meta_fails: true, ..Default::default() };
        let (res, _) = run(&r, &rich, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("metadatos") && w.contains("qpdf no pudo escribir"), "{w}");
        assert!(t.path().join("Lote_001_p3.pdf").exists());

        // Con marcadores que también fallan, los dos avisos van juntos.
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.metadata = true;
        r.bookmarks = true;
        let both = Marking { fail: true, ..Default::default() };
        // `Marking` no falla metadatos: solo se comprueba que el aviso de marcadores sigue intacto.
        let (res, _) = run(&r, &both, &AtomicBool::new(false));
        assert!(res[0].warning.as_deref().is_some_and(|w| w.contains("Se unió sin marcadores")), "{:?}", res[0].warning);
    }

    /// Merger que anota el orden de las operaciones y lo que se le pide para la hoja índice.
    #[derive(Default)]
    struct Indexing {
        order: std::sync::Mutex<Vec<&'static str>>,
        sheets: std::sync::Mutex<Vec<(crate::indexsheet::IndexSheet, bool)>>,
        marks: std::sync::Mutex<Vec<Vec<crate::engine::Bookmark>>>,
        fails: bool,
        merge_fails: bool,
    }
    impl PdfMerger for Indexing {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.merge_fails {
                return Err(EngineError::Corrupt("roto".into()));
            }
            FakeMerger.merge(i, o)
        }
        fn add_index(&self, pdf: &Path, sheet: &crate::indexsheet::IndexSheet) -> Result<u32, EngineError> {
            self.order.lock().unwrap().push("indice");
            self.sheets.lock().unwrap().push((sheet.clone(), pdf.exists()));
            if self.fails {
                Err(EngineError::Corrupt("sin memoria".into()))
            } else {
                Ok(crate::indexsheet::page_count(sheet.entries.len()))
            }
        }
        fn add_bookmarks(&self, _pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.order.lock().unwrap().push("marcadores");
            self.marks.lock().unwrap().push(marks.to_vec());
            Ok(())
        }
        fn set_metadata(&self, _pdf: &Path, _entries: &[(String, String)]) -> Result<(), EngineError> {
            self.order.lock().unwrap().push("metadatos");
            Ok(())
        }
    }

    #[test]
    fn the_index_sheet_lists_each_document_with_its_start_page_counting_the_sheet_itself() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("Factura ñ.PDF", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        let sheets = m.sheets.lock().unwrap();
        assert_eq!(sheets.len(), 1);
        assert!(sheets[0].1, "se antepone sobre el .part, antes de sellar");
        assert_eq!(sheets[0].0.title, "Lote_001_p6", "el título es el nombre definitivo del lote");
        assert_eq!(sheets[0].0.entries, vec![("a".to_string(), 2), ("Factura ñ".to_string(), 5)], "la hoja ocupa la página 1");
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].warning, None);
    }

    #[test]
    fn with_an_index_sheet_page_ranges_bookmarks_and_totals_count_it_but_the_file_name_does_not() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3), ("b.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        // {paginas} y el límite del plan hablan de páginas de CONTENIDO: la hoja índice no altera el nombre.
        assert_eq!(res[0].file.as_deref(), Some("Lote_001_p6.pdf"));
        // El PDF real tiene una página más y todos los rangos y marcadores cuentan con ella.
        assert_eq!((res[0].pages, res[0].index_pages), (7, 1));
        let ranges: Vec<(u32, u32)> = res[0].docs.iter().map(|d| (d.start_page, d.end_page)).collect();
        assert_eq!(ranges, vec![(2, 4), (5, 7)]);
        let marks = m.marks.lock().unwrap();
        assert_eq!(marks[0].iter().map(|b| b.page).collect::<Vec<_>>(), vec![2, 5]);
        assert_eq!(*m.order.lock().unwrap(), vec!["indice", "marcadores"], "primero el índice: los marcadores se escriben sobre el PDF ya completo");
    }

    #[test]
    fn a_long_index_sheet_shifts_everything_by_its_page_count() {
        let t = tempdir().unwrap();
        let docs: Vec<(String, u32)> = (0..41).map(|i| (format!("d{i:02}.pdf"), 1)).collect();
        let refs: Vec<(&str, u32)> = docs.iter().map(|(n, p)| (n.as_str(), *p)).collect();
        let mut r = req(t.path(), vec![named_job(1, &refs)], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let (res, _) = run(&r, &Indexing::default(), &AtomicBool::new(false));
        assert_eq!((res[0].pages, res[0].index_pages), (43, 2));
        assert_eq!((res[0].docs[0].start_page, res[0].docs[40].end_page), (3, 43));
    }

    #[test]
    fn if_the_index_sheet_fails_the_lot_is_sealed_without_it_and_nothing_shifts() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing { fails: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let w = res[0].warning.clone().unwrap_or_default();
        assert!(w.contains("hoja índice") && w.contains("sin memoria"), "{w}");
        assert_eq!((res[0].pages, res[0].index_pages, res[0].docs[0].start_page), (3, 0, 1));
        assert_eq!(m.marks.lock().unwrap()[0][0].page, 1, "los marcadores no se desplazan si no hay hoja");
        assert!(t.path().join("Lote_001_p3.pdf").exists());
    }

    #[test]
    fn without_the_option_no_index_sheet_is_requested() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert!(m.sheets.lock().unwrap().is_empty());
        assert_eq!(res[0].index_pages, 0);
    }

    #[test]
    fn a_failed_lot_never_gets_an_index_sheet() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        let m = Indexing { merge_fails: true, ..Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(m.sheets.lock().unwrap().is_empty());
    }

    #[test]
    fn a_lot_whose_only_document_exceeds_the_limit_says_so_in_its_result() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.extras.exceeds = vec![2];
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!((res[0].exceeds, res[1].exceeds), (false, true));
    }

    #[test]
    fn each_document_reports_its_page_range_inside_the_lot() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![named_job(1, &[("a.pdf", 2), ("b.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let d: Vec<(&str, u32, u32)> = res[0].docs.iter().map(|d| (d.name.as_str(), d.start_page, d.end_page)).collect();
        assert_eq!(d, vec![("a.pdf", 1, 2), ("b.pdf", 3, 5)]);
        assert_eq!(res[0].output.as_deref().map(|p| p.ends_with("Lote_001_p5.pdf")), Some(true));
    }

    #[test]
    fn unique_path_counts_up() {
        let t = tempdir().unwrap();
        let p = t.path().join("a.pdf");
        fs::write(&p, b"x").unwrap();
        fs::write(t.path().join("a (2).pdf"), b"x").unwrap();
        assert_eq!(unique_path(&p), t.path().join("a (3).pdf"));
    }

    /// Falla solo el lote que se une en segundo lugar; los demás se unen.
    struct FailSecond(std::sync::atomic::AtomicU32);
    impl PdfMerger for FailSecond {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.0.fetch_add(1, Ordering::SeqCst) == 1 {
                Failing.merge(i, o)
            } else {
                FakeMerger.merge(i, o)
            }
        }
    }

    #[test]
    fn progress_names_the_lot_that_failed_in_the_middle_and_the_others_stay_sealed() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5])], Layout::Flat, Conflict::Rename);
        let (res, ev) = run(&r, &FailSecond(Default::default()), &AtomicBool::new(false));
        assert_eq!(res.iter().map(|l| l.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Failed, LotStatus::Sealed]);
        let last = ev.last().unwrap();
        assert_eq!(last.phase, "seal");
        let marks: Vec<(u32, LotStatus)> = last.outcomes.iter().map(|m| (m.n, m.status)).collect();
        assert_eq!(marks, [(1, LotStatus::Sealed), (2, LotStatus::Failed), (3, LotStatus::Sealed)]);
        // El fallo se anuncia en el momento en que ocurre, no al final.
        let at_failure = ev.iter().find(|p| p.phase == "seal" && p.lot == 2).unwrap();
        assert_eq!(at_failure.outcomes.iter().map(|m| m.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Failed]);
        assert_eq!(at_failure.lots_sealed, 1);
        // Mientras se une el tercero ya consta el fallo del segundo.
        let third = ev.iter().find(|p| p.phase == "merge" && p.lot == 3).unwrap();
        assert!(third.outcomes.iter().any(|m| m.n == 2 && m.status == LotStatus::Failed));
    }

    #[test]
    fn progress_reports_a_skipped_lot_as_skipped_not_failed() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001_p3.pdf"), b"viejo").unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Skip);
        let (_, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let marks: Vec<LotStatus> = ev.last().unwrap().outcomes.iter().map(|m| m.status).collect();
        assert_eq!(marks, [LotStatus::Skipped, LotStatus::Sealed]);
    }

    #[test]
    fn the_run_announces_its_real_phases_in_order() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3, 2]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (_, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let mut seq: Vec<(String, u32)> = ev.iter().map(|p| (p.phase.clone(), p.lot)).collect();
        seq.dedup();
        let want: Vec<(String, u32)> = [("analyze", 0), ("group", 0), ("group", 1), ("group", 2), ("merge", 1), ("seal", 1), ("merge", 2), ("seal", 2)].iter().map(|(p, n)| ((*p).to_owned(), *n)).collect();
        assert_eq!(seq, want);
        assert!(ev[0].outcomes.is_empty() && ev[0].pct == 0.0, "al analizar no hay nada unido");
        let started = ev.iter().find(|p| p.phase == "merge" && p.lot == 2).unwrap();
        assert_eq!((started.pdfs_done, started.pages_done, started.lots_sealed), (2, 5, 1));
    }

    #[test]
    fn the_index_sheet_step_is_announced_only_when_the_option_is_on() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![named_job(1, &[("a.pdf", 3)])], Layout::Flat, Conflict::Rename);
        let (_, off) = run(&r, &Rich::default(), &AtomicBool::new(false));
        assert!(off.iter().all(|p| p.phase != "index"));
        r.extras.index_sheet = true;
        let (_, on) = run(&r, &Rich::default(), &AtomicBool::new(false));
        let phases: Vec<&str> = on.iter().map(|p| p.phase.as_str()).collect();
        let (m, i, s) = (phases.iter().position(|p| *p == "merge"), phases.iter().position(|p| *p == "index"), phases.iter().position(|p| *p == "seal"));
        assert!(m < i && i < s, "{phases:?}");
    }

    #[test]
    fn progress_after_summarises_the_results_for_the_closing_phases() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FailSecond(Default::default()), &AtomicBool::new(false));
        let p = progress_after(&r, &res, "reports");
        assert_eq!((p.phase.as_str(), p.lot, p.lots_total, p.lots_sealed, p.pdfs_done), ("reports", 2, 2, 1, 2));
        assert_eq!(p.outcomes.len(), 2);
        assert!((p.pct - 1.0).abs() < 1e-9);
        assert_eq!(progress_after(&r, &[], "save").lot, 0);
    }

    #[test]
    fn a_progress_without_outcomes_still_deserializes() {
        let p: Progress = serde_json::from_str(r#"{"phase":"merge","lot":1,"lotsTotal":1,"pdfsDone":0,"pagesDone":0,"lotsSealed":0,"pct":0.0}"#).unwrap();
        assert!(p.outcomes.is_empty());
    }

    // ---------------------------------------------------------------------------------------------
    // Re-corte por peso real
    // ---------------------------------------------------------------------------------------------

    /// Motor de prueba con peso controlado: cada archivo pesa `fixed + páginas × per_page` bytes.
    #[derive(Default)]
    struct SizedMerger {
        per_page: u64,
        fixed: u64,
        calls: std::sync::atomic::AtomicU32,
        /// Llamada (desde 1) en la que se cancela / falla; 0 = nunca.
        cancel_on: u32,
        fail_on: u32,
    }

    impl SizedMerger {
        fn new(per_page: u64) -> Self {
            Self { per_page, ..Self::default() }
        }
    }

    impl PdfMerger for SizedMerger {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            self.merge_cancellable(i, o, &AtomicBool::new(false))
        }

        fn merge_cancellable(&self, i: &[MergeInput], o: &Path, _c: &AtomicBool) -> Result<u32, EngineError> {
            let call = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
            let pages: u32 = i.iter().map(|x| x.pages).sum();
            let mut body = b"%PDF-1.7 ".to_vec();
            body.resize((self.fixed + u64::from(pages) * self.per_page) as usize, b'x');
            fs::write(o, body).unwrap();
            if call == self.cancel_on {
                return Err(EngineError::Cancelled);
            }
            if call == self.fail_on {
                return Err(EngineError::Io("disco lleno".into()));
            }
            Ok(pages)
        }
    }

    /// Una petición con límite de peso `max` y el re-corte encendido.
    fn weighted(dest: &Path, lots: Vec<LotJob>, layout: Layout, max: u64) -> MergeRequest {
        let mut r = req(dest, lots, layout, Conflict::Rename);
        r.extras.rules.max_bytes = Some(max);
        r
    }

    fn files_in(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    fn doc_names(rs: &[LotResult]) -> Vec<String> {
        rs.iter().flat_map(|r| r.docs.iter().map(|d| d.name.clone())).collect()
    }

    #[test]
    fn a_lot_over_the_weight_limit_is_recut_and_each_part_fits() {
        let t = tempdir().unwrap();
        // 6 documentos de 5 páginas: 30 páginas × 100 B = 3000 B; el límite son 2500 B.
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 2, "{res:?}");
        assert!(res.iter().all(|x| x.status == LotStatus::Sealed && x.bytes <= 2500 && x.n == 1), "{res:?}");
        assert_eq!((res[0].part, res[1].part), (1, 2));
        let info = res[0].recut.as_ref().expect("la parte inicial lleva la información");
        assert_eq!((info.parts, info.attempts, info.head, info.first_bytes, info.limit_bytes), (2, 1, true, 3000, 2500));
        assert!(!res[1].recut.as_ref().unwrap().head);
        assert_eq!(doc_names(&res), (0..6).map(|i| format!("d1_{i}.pdf")).collect::<Vec<_>>(), "ningún documento se pierde ni se repite, en su orden");
        assert_eq!(res[0].docs.len() + res[1].docs.len(), 6);
        // Un re-corte exitoso no es un aviso.
        assert!(res.iter().all(|x| x.warning.is_none() && x.warning_msgs.is_empty()));
    }

    #[test]
    fn the_tail_part_is_named_with_a_letter_and_other_lots_keep_their_numbers() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[2]), job(2, &[5, 5, 5, 5, 5, 5]), job(3, &[2])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        let files: Vec<_> = res.iter().map(|x| x.file.clone().unwrap()).collect();
        assert_eq!(files, ["Lote_001_p2.pdf", "Lote_002_p20.pdf", "Lote_002b_p10.pdf", "Lote_003_p2.pdf"]);
        assert_eq!(res.iter().map(|x| (x.n, x.part)).collect::<Vec<_>>(), [(1, 1), (2, 1), (2, 2), (3, 1)]);
        assert!(res[0].recut.is_none() && res[3].recut.is_none(), "los demás lotes no cambian");
        assert_eq!(files_in(t.path()), ["Lote_001_p2.pdf", "Lote_002_p20.pdf", "Lote_002b_p10.pdf", "Lote_003_p2.pdf"]);
    }

    #[test]
    fn a_single_document_over_the_limit_is_sealed_with_a_warning_and_not_recut() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert!(res[0].recut.is_none());
        assert_eq!(res[0].warning_msgs.first().map(|m| m.code.as_str()), Some("engine.recut.singleDoc"));
        assert!(res[0].warning.as_deref().unwrap().contains("un solo documento"), "{:?}", res[0].warning);
    }

    #[test]
    fn a_single_document_already_marked_as_exceeding_does_not_get_a_second_warning() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        r.extras.exceeds = vec![1];
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert!(res[0].warning.is_none() && res[0].exceeds);
    }

    #[test]
    fn after_two_retries_the_last_attempt_is_sealed_with_a_warning() {
        let t = tempdir().unwrap();
        // Cada archivo pesa de más pase lo que pase (coste fijo mayor que el límite).
        let merger = SizedMerger { per_page: 10, fixed: 2600, ..SizedMerger::default() };
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(merger.calls.load(Ordering::SeqCst), 3 + 2, "3 uniones del lote y, tras el tope de la corrida, 1 por cada cola");
        assert!(res.iter().all(|x| x.status == LotStatus::Sealed));
        let head = &res[0];
        assert_eq!(head.warning_msgs.first().map(|m| (m.code.as_str(), m.params["attempts"].as_str())), Some(("engine.recut.stillOver", "2")));
        assert!(head.warning.as_deref().unwrap().contains("tras 2 reintentos"), "{:?}", head.warning);
        // Las colas no tienen presupuesto de corrida: se sellan con el aviso del tope.
        assert!(res[1..].iter().all(|x| x.warning_msgs.iter().any(|m| m.code == "engine.recut.capped")), "{res:?}");
        assert_eq!(doc_names(&res).len(), 8);
        assert!(files_in(t.path()).iter().all(|f| !f.ends_with(".part")));
    }

    #[test]
    fn recut_by_weight_off_never_splits_but_warns() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        r.extras.rules.recut_by_weight = false;
        let merger = SizedMerger::new(100);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(res.len(), 1);
        assert_eq!(merger.calls.load(Ordering::SeqCst), 1);
        assert!(res[0].recut.is_none());
        assert_eq!(res[0].warning_msgs[0].code, "engine.recut.off");
    }

    #[test]
    fn no_weight_limit_means_no_recut_and_no_extra_warning() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, Conflict::Rename);
        let merger = SizedMerger::new(100_000);
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!((res.len(), merger.calls.load(Ordering::SeqCst)), (1, 1));
        assert!(res[0].warning.is_none() && res[0].recut.is_none());
    }

    #[test]
    fn a_lot_exactly_at_the_limit_is_not_recut() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5])], Layout::Flat, 1000);
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.len(), 1, "pesa 1000 y el límite es 1000: no supera");
    }

    #[test]
    fn a_recut_leaves_no_part_file_or_empty_folder() {
        for layout in [Layout::Flat, Layout::Subfolder] {
            let t = tempdir().unwrap();
            let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], layout, 2500);
            let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
            assert_eq!(res.len(), 2);
            let mut stack = vec![t.path().to_path_buf()];
            let mut pdfs = 0;
            while let Some(d) = stack.pop() {
                let entries: Vec<_> = fs::read_dir(&d).unwrap().flatten().collect();
                assert!(d == t.path() || !entries.is_empty(), "carpeta vacía: {d:?}");
                for e in entries {
                    let p = e.path();
                    assert!(!p.to_string_lossy().ends_with(".part"), "quedó {p:?}");
                    if p.is_dir() {
                        stack.push(p);
                    } else {
                        pdfs += 1;
                    }
                }
            }
            assert_eq!(pdfs, 2);
            if layout == Layout::Subfolder {
                assert!(t.path().join("Lote_001b_p10").join("Lote_001b_p10.pdf").exists());
                assert!(t.path().join("Lote_001_p20").join("Lote_001_p20.pdf").exists());
            }
        }
    }

    #[test]
    fn cancelling_during_a_retry_leaves_nothing_and_reports_nothing_for_that_lot() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Subfolder, 2500);
        let merger = SizedMerger { per_page: 100, cancel_on: 2, ..SizedMerger::default() };
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert!(res.is_empty(), "{res:?}");
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "ni .part ni carpetas");
    }

    #[test]
    fn cancelling_while_the_tail_is_merged_keeps_the_sealed_head_and_reports_the_run_as_incomplete() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let merger = SizedMerger { per_page: 100, cancel_on: 3, ..SizedMerger::default() };
        let mut results = Vec::new();
        let complete = run_merge_into(&r, &merger, &AtomicBool::new(false), &AtomicBool::new(false), &mut |_| {}, chrono::Local::now(), &mut results);
        assert!(!complete);
        assert_eq!(results.len(), 1);
        assert_eq!(files_in(t.path()), ["Lote_001_p20.pdf"]);
    }

    #[test]
    fn a_failed_retry_does_not_seal_the_overweight_first_attempt() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        let merger = SizedMerger { per_page: 100, fail_on: 2, ..SizedMerger::default() };
        let (res, _) = run(&r, &merger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(res[0].error.as_deref().unwrap().contains("disco lleno"));
        assert!(files_in(t.path()).iter().all(|f| f.ends_with(".pdf") && f != "Lote_001_p30.pdf"), "{:?}", files_in(t.path()));
        assert!(!t.path().join("Lote_001_p30.pdf").exists());
    }

    #[test]
    fn a_skip_conflict_on_the_tail_name_skips_only_that_part() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote_001b_p10.pdf"), b"viejo").unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        r.conflict = Conflict::Skip;
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert_eq!(res.iter().map(|x| x.status).collect::<Vec<_>>(), [LotStatus::Sealed, LotStatus::Skipped]);
        assert_eq!(fs::read(t.path().join("Lote_001b_p10.pdf")).unwrap(), b"viejo");
    }

    #[test]
    fn progress_reports_the_recut_phase_and_a_growing_total() {
        let t = tempdir().unwrap();
        let r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5]), job(2, &[2])], Layout::Flat, 2500);
        let (res, ev) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        let cut = ev.iter().find(|p| p.phase == "recut").expect("anuncia el re-corte");
        assert_eq!((cut.lot, cut.lots_total, cut.extra_lots), (1, 3, 1));
        assert!(ev.iter().filter(|p| p.phase == "merge").all(|p| p.extra_lots == 0 || p.lot == 2));
        let last = ev.last().unwrap();
        assert_eq!((last.lots_total, last.extra_lots, last.lots_sealed), (3, 1, 3));
        assert_eq!(last.outcomes.iter().map(|m| (m.n, m.part)).collect::<Vec<_>>(), [(1, 1), (1, 2), (2, 1)]);
        assert!((last.pct - 1.0).abs() < 1e-9 && last.pdfs_done == 7);
        let p = progress_after(&r, &res, "reports");
        assert_eq!((p.lots_total, p.extra_lots, p.lots_sealed, p.pdfs_done), (3, 1, 3, 7), "los documentos del lote re-cortado cuentan una vez");
    }

    #[test]
    fn choose_cut_always_keeps_at_least_one_and_moves_at_least_one() {
        // Generador congruencial con semilla fija: 200 casos reproducibles.
        let mut seed = 0x2545_f491_u64;
        let mut next = move |m: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % m
        };
        for _ in 0..200 {
            let len = 2 + next(12) as usize;
            let sizes: Vec<u64> = (0..len).map(|_| 1 + next(5_000_000)).collect();
            let est: u64 = sizes.iter().sum();
            let limit = 1 + next(est);
            let real = est + next(est / 4 + 1);
            for attempt in [1, 2] {
                let keep = choose_cut(&sizes, real, limit, next(11) as u32, attempt);
                assert!((1..len).contains(&keep), "keep={keep} len={len} sizes={sizes:?} real={real} limit={limit}");
            }
        }
    }

    #[test]
    fn choose_cut_keeps_more_documents_when_the_limit_grows() {
        let sizes = [4_000_000_u64; 8];
        let real = 33_000_000;
        let keeps: Vec<usize> = [8_000_000_u64, 12_000_000, 16_000_000, 24_000_000, 30_000_000].iter().map(|w| choose_cut(&sizes, real, *w, 5, 1)).collect();
        assert!(keeps.windows(2).all(|p| p[0] <= p[1]), "{keeps:?}");
        assert_eq!(keeps[0], 1);
        assert!(*keeps.last().unwrap() <= 7);
    }

    #[test]
    fn choose_cut_moves_just_the_last_document_when_the_excess_is_small() {
        let sizes = [2_000_000_u64; 5];
        assert_eq!(choose_cut(&sizes, 10_300_000, 10_000_000, 0, 1), 4);
    }

    #[test]
    fn choose_cut_never_trusts_a_ratio_below_one_and_the_second_try_is_more_conservative() {
        let sizes = [3_000_000_u64; 4];
        // El PDF pesó MENOS que los originales: se trata como proporción 1 (nunca se corta de más el primer intento).
        assert_eq!(choose_cut(&sizes, 9_000_000, 9_000_000, 0, 1), 2);
        assert_eq!(choose_cut(&sizes, 1, 9_000_000, 0, 1), 2);
        assert!(choose_cut(&sizes, 12_500_000, 10_000_000, 0, 2) <= choose_cut(&sizes, 12_500_000, 10_000_000, 0, 1));
        assert_eq!(choose_cut(&[5], 9, 3, 0, 1), 1);
    }

    #[test]
    fn a_request_without_the_new_fields_deserializes_with_recut_on_and_spanish() {
        let r: crate::report::Rules = serde_json::from_str(r#"{"maxPages":null,"maxBytes":1000,"slackPercent":5,"order":"","descending":false}"#).unwrap();
        assert!(r.recut_by_weight);
        let e: crate::report::Extras = serde_json::from_str("{}").unwrap();
        assert_eq!(e.locale, "es");
        assert!(e.rules.recut_by_weight);
        let m: LotMark = serde_json::from_str(r#"{"n":2,"status":"sealed"}"#).unwrap();
        assert_eq!(m.part, 1);
        let p: Progress = serde_json::from_str(r#"{"phase":"merge","lot":1,"lotsTotal":1,"pdfsDone":0,"pagesDone":0,"lotsSealed":0,"pct":0.0}"#).unwrap();
        assert_eq!(p.extra_lots, 0);
    }

    #[test]
    fn warnings_come_with_codes_and_render_in_the_language_of_the_request() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[40])], Layout::Flat, 2500);
        r.extras.locale = "en".into();
        let (res, _) = run(&r, &SizedMerger::new(100), &AtomicBool::new(false));
        assert!(res[0].warning.as_deref().unwrap().contains("single document"), "{:?}", res[0].warning);
        assert_eq!(res[0].warning_msgs[0].params["real"], "4000");
    }

    fn ranged(n: u32, name: &str, pages: u32, ranges: &[(u32, u32)]) -> LotJob {
        let mut j = named_job(n, &[(name, pages)]);
        j.inputs[0].ranges = ranges.iter().map(|&(from, to)| crate::engine::PageRange { from, to }).collect();
        j
    }

    #[test]
    fn selected_pages_drive_the_expected_count_the_docs_and_the_progress() {
        let t = tempdir().unwrap();
        let mut two = ranged(1, "a.pdf", 10, &[(1, 3), (8, 10)]);
        two.inputs.push(MergeInput::plain("b.pdf", None, 4));
        let r = req(t.path(), vec![two], Layout::Flat, Conflict::Rename);
        let (res, prog) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!((res[0].status, res[0].pages), (LotStatus::Sealed, 10), "6 seleccionadas + 4");
        assert_eq!((res[0].docs[0].pages, res[0].docs[0].start_page, res[0].docs[0].end_page), (6, 1, 6));
        assert_eq!((res[0].docs[1].pages, res[0].docs[1].start_page, res[0].docs[1].end_page), (4, 7, 10));
        assert_eq!(prog.last().unwrap().pages_done, 10, "el progreso cuenta lo seleccionado, no las páginas del original");
        assert!((prog.last().unwrap().pct - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn a_merger_that_writes_a_different_count_than_the_selection_fails_the_lot() {
        struct Whole;
        impl PdfMerger for Whole {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                let total: u32 = i.iter().map(|x| x.pages).sum();
                fs::write(o, b"%PDF").unwrap();
                Ok(total)
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![ranged(1, "a.pdf", 10, &[(1, 3)])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &Whole, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(res[0].error_msg.as_ref().unwrap().code, "engine.merge.pageMismatch");
    }

    #[test]
    fn the_index_sheet_and_the_bookmarks_use_the_selected_pages() {
        let t = tempdir().unwrap();
        let mut j = ranged(1, "a.pdf", 10, &[(2, 4)]);
        j.inputs.push(MergeInput::plain("b.pdf", None, 2));
        let mut r = req(t.path(), vec![j], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let sheets = m.sheets.lock().unwrap();
        let pages: Vec<u32> = sheets[0].0.entries.iter().map(|e| e.1).collect();
        assert_eq!(pages, vec![2, 5], "a.pdf aporta 3 páginas tras la hoja de 1");
        let marks = m.marks.lock().unwrap();
        assert_eq!(marks[0].iter().map(|b| b.page).collect::<Vec<_>>(), vec![2, 5]);
    }

    #[test]
    fn source_bookmarks_are_clipped_and_renumbered_to_the_selected_pages() {
        use crate::engine::Bookmark;
        let marks = vec![Bookmark::at("fuera", 1), Bookmark::at("a", 3), Bookmark::at("b", 7), Bookmark::at("tras", 9), Bookmark::at("rota", 99)];
        let ranges = [crate::engine::PageRange { from: 3, to: 4 }, crate::engine::PageRange { from: 7, to: 8 }];
        let out = shift_outline_clipped(&marks, 10, 9, &ranges);
        assert_eq!(out.iter().map(|b| b.page).collect::<Vec<_>>(), vec![0, 11, 13, 0, 0]);
        let whole = shift_outline_clipped(&marks, 10, 9, &[]);
        assert_eq!(whole.iter().map(|b| b.page).collect::<Vec<_>>(), vec![11, 13, 17, 19, 0], "sin rangos es el comportamiento anterior");
    }

    #[test]
    fn the_run_id_is_echoed_in_every_progress_event_and_absent_without_one() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[2]), job(2, &[3])], Layout::Flat, Conflict::Rename);
        let (_, prog) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(prog.iter().all(|p| p.run_id.is_none()));
        assert!(!serde_json::to_string(&prog[0]).unwrap().contains("runId"), "sin identidad no se emite el campo");
        r.run_id = Some("corrida-1".into());
        r.dest = t.path().join("otra");
        let (res, prog) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(prog.iter().all(|p| p.run_id.as_deref() == Some("corrida-1")));
        assert_eq!(progress_after(&r, &res, "save").run_id.as_deref(), Some("corrida-1"));
        assert!(serde_json::to_string(&prog[0]).unwrap().contains(r#""runId":"corrida-1""#));
    }

    #[test]
    fn a_request_without_run_id_or_post_deserializes_with_defaults_and_post_never_leaks_its_keys() {
        let base = serde_json::json!({
            "lots": [], "dest": "C:/x", "template": "t", "layout": "flat", "conflict": "rename"
        });
        let r: MergeRequest = serde_json::from_value(base.clone()).unwrap();
        assert!(r.run_id.is_none() && r.post.encrypt.is_none() && r.post.normalize.is_none());
        assert_eq!(r.post.verify, crate::engine::VerifyLevel::Fast);
        assert!(!r.post.normalize_best_effort && !r.post.verify_exhaustive);
        let mut with = base;
        with["post"] = serde_json::json!({"encrypt": {"user": "clave-e2e", "owner": "clave-e2e-dueño", "print": true}, "verify": "full"});
        let r: MergeRequest = serde_json::from_value(with).unwrap();
        assert!(r.post.encrypt.is_some());
        for text in [format!("{r:?}"), serde_json::to_string(&r).unwrap()] {
            assert!(!text.contains("clave-e2e"), "la clave no debe aparecer: {text}");
        }
    }

    #[test]
    fn overwrite_targets_covers_subfolders_extra_parts_and_dedupes_repeated_names() {
        let t = tempdir().unwrap();
        let now = chrono::Local::now();
        // Subcarpeta por lote: el archivo vive dentro de la carpeta del lote.
        let mut r = req(t.path(), vec![job(1, &[2]), job(2, &[3])], Layout::Subfolder, Conflict::Overwrite);
        assert!(overwrite_targets(&r, &now).unwrap().is_empty());
        let sub = t.path().join("Lote_002_p3");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("Lote_002_p3.pdf"), b"x").unwrap();
        let found = overwrite_targets(&r, &now).unwrap();
        assert_eq!(found, vec![sub.join("Lote_002_p3.pdf")]);
        // Con límite de peso y re-corte también se vigilan las partes extra (b, c).
        r.layout = Layout::Flat;
        r.extras.rules.max_bytes = Some(1000);
        fs::write(t.path().join("Lote_001b_p2.pdf"), b"x").unwrap();
        let found = overwrite_targets(&r, &now).unwrap();
        assert!(found.iter().any(|p| p.ends_with("Lote_001b_p2.pdf")), "{found:?}");
        // Una plantilla que repite el nombre en dos lotes no lo cuenta dos veces.
        let mut same = req(t.path(), vec![job(1, &[2]), job(2, &[2])], Layout::Flat, Conflict::Overwrite);
        same.template = "Fijo".into();
        fs::write(t.path().join("Fijo.pdf"), b"x").unwrap();
        assert_eq!(overwrite_targets(&same, &now).unwrap().len(), 1);
    }

    // ---------------------------------------------------------------------------------------------
    // Lote 1: reintento por archivos en uso (P5), enlaces (P9), rutas largas (P8), espacio (P7),
    // Agrupar y progreso por documento (P6) y pausa por tramos (P3)
    // ---------------------------------------------------------------------------------------------

    fn opts_with(step_pages: u32, space: Arc<dyn Space>) -> RunOpts {
        RunOpts { backoff: vec![Duration::ZERO; 3], space, step_pages, step_bytes: u64::MAX }
    }

    fn quick_opts() -> RunOpts {
        opts_with(u32::MAX, Arc::new(space::FixedSpace(None)))
    }

    fn run_opts(r: &MergeRequest, m: &dyn PdfMerger, o: &RunOpts) -> (Vec<LotResult>, Vec<Progress>) {
        let mut events = Vec::new();
        let mut results = Vec::new();
        run_merge_opts(r, m, &AtomicBool::new(false), &AtomicBool::new(false), &mut |p| events.push(p), chrono::Local::now(), &mut results, o);
        (results, events)
    }

    fn leftovers(dir: &Path) -> Vec<String> {
        fn walk(d: &Path, out: &mut Vec<String>) {
            for e in fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                } else {
                    let n = e.file_name().to_string_lossy().into_owned();
                    if n.contains(".part") {
                        out.push(n);
                    }
                }
            }
        }
        let mut v = Vec::new();
        walk(dir, &mut v);
        v
    }

    /// Falla con «archivo en uso» las primeras `fail` llamadas y luego une de verdad.
    struct LockedFirst {
        fail: u32,
        calls: std::sync::atomic::AtomicU32,
    }
    impl PdfMerger for LockedFirst {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.calls.fetch_add(1, Ordering::SeqCst) < self.fail {
                fs::write(o, b"a medias").unwrap();
                return Err(EngineError::Io(crate::engine::Detail::new("locked")));
            }
            FakeMerger.merge(i, o)
        }
    }

    #[test]
    fn a_merge_blocked_by_another_program_is_retried_and_seals_with_a_notice() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let m = LockedFirst { fail: 2, calls: Default::default() };
        let (res, _) = run_opts(&r, &m, &quick_opts());
        assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
        assert_eq!(m.calls.load(Ordering::SeqCst), 3);
        let w = res[0].warning_msgs.iter().find(|w| w.code == "engine.merge.lockedRetried").expect("avisa del reintento");
        assert_eq!(w.params["count"], "2");
        assert!(leftovers(t.path()).is_empty());
    }

    #[test]
    fn a_merge_that_stays_blocked_fails_after_three_retries_with_the_lock_cause() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let m = LockedFirst { fail: 4, calls: Default::default() };
        let (res, _) = run_opts(&r, &m, &quick_opts());
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(res[0].error_msg.as_ref().map(|e| e.code.as_str()), Some("engine.detail.locked"));
        assert_eq!(m.calls.load(Ordering::SeqCst) as usize, 4 + 1, "4 intentos del primer lote y 1 del segundo, que ya no falla");
        assert_eq!(res[1].status, LotStatus::Sealed);
        assert!(leftovers(t.path()).is_empty(), "{:?}", leftovers(t.path()));
    }

    #[test]
    fn a_real_error_is_never_retried() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let m = Counting(Default::default());
        struct Corrupt<'a>(&'a Counting);
        impl PdfMerger for Corrupt<'_> {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                self.0.merge(i, o).ok();
                Err(EngineError::Corrupt("roto".into()))
            }
        }
        let (res, _) = run_opts(&r, &Corrupt(&m), &quick_opts());
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(m.0.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_lot_in_one_step_still_makes_a_single_engine_call() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[20, 30, 40])], Layout::Flat, Conflict::Rename);
        let m = Counting(Default::default());
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(m.0.load(Ordering::SeqCst), 1, "≤ 150 páginas y 64 MB: una sola llamada al motor");
    }

    #[test]
    fn a_big_lot_is_merged_in_steps_and_ends_with_the_same_pages_and_no_leftovers() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[200; 8])], Layout::Flat, Conflict::Rename);
        let m = Counting(Default::default());
        let (res, events) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!((res[0].status, res[0].pages), (LotStatus::Sealed, 1600), "{res:?}");
        assert_eq!(m.0.load(Ordering::SeqCst), 8 + 1, "ocho tramos y la unión final");
        assert!(leftovers(t.path()).is_empty(), "{:?}", leftovers(t.path()));
        // El documento en curso avanza de forma monótona y el progreso por tramos llega al final.
        let idx: Vec<u32> = events.iter().filter(|e| e.phase == "merge").filter_map(|e| e.doc.as_ref().map(|d| d.index)).collect();
        assert!(idx.windows(2).all(|w| w[0] <= w[1]), "{idx:?}");
        assert_eq!(idx.first(), Some(&1));
        assert_eq!(idx.last(), Some(&8));
        let pages: Vec<u32> = events.iter().map(|e| e.pages_done).collect();
        assert!(pages.windows(2).all(|w| w[0] <= w[1]), "las páginas nunca retroceden: {pages:?}");
        assert_eq!(events.last().map(|e| e.pages_done), Some(1600));
    }

    /// Pulsa la pausa mientras une el tramo `at` (desde 1).
    struct PausesAt<'a> {
        at: u32,
        pause: &'a AtomicBool,
        calls: std::sync::atomic::AtomicU32,
    }
    impl PdfMerger for PausesAt<'_> {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            if self.calls.fetch_add(1, Ordering::SeqCst) + 1 == self.at {
                self.pause.store(true, Ordering::SeqCst);
            }
            FakeMerger.merge(i, o)
        }
    }

    #[test]
    fn pausing_in_the_middle_of_a_big_lot_stops_after_the_step_and_resumes_to_the_same_result() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[200; 6])], Layout::Flat, Conflict::Rename);
        let (pause, cancel) = (AtomicBool::new(false), AtomicBool::new(false));
        let m = PausesAt { at: 3, pause: &pause, calls: Default::default() };
        let events = std::sync::Mutex::new(Vec::new());
        std::thread::scope(|s| {
            let h = s.spawn(|| {
                let mut results = Vec::new();
                run_merge_opts(&r, &m, &cancel, &pause, &mut |p| events.lock().unwrap().push(p), chrono::Local::now(), &mut results, &quick_steps(150));
                results
            });
            std::thread::sleep(Duration::from_millis(400));
            assert_eq!(m.calls.load(Ordering::SeqCst), 3, "se detiene al terminar el tramo en curso, no antes ni después");
            assert!(events.lock().unwrap().iter().any(|e| e.paused), "la interfaz se entera de que está en pausa");
            assert!(!t.path().join("Lote_001_p1200.pdf").exists(), "en pausa no se sella nada");
            pause.store(false, Ordering::SeqCst);
            let results = h.join().unwrap();
            assert_eq!((results[0].status, results[0].pages), (LotStatus::Sealed, 1200));
        });
        let ev = events.lock().unwrap();
        assert!(!ev.last().unwrap().paused, "al reanudar deja de estar en pausa");
        assert_eq!(m.calls.load(Ordering::SeqCst), 6 + 1);
        assert!(leftovers(t.path()).is_empty());
    }

    fn quick_steps(step_pages: u32) -> RunOpts {
        opts_with(step_pages, Arc::new(space::FixedSpace(None)))
    }

    #[test]
    fn cancelling_while_paused_between_steps_leaves_no_part_files() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[200; 6])], Layout::Flat, Conflict::Rename);
        let (pause, cancel) = (AtomicBool::new(false), AtomicBool::new(false));
        let m = PausesAt { at: 2, pause: &pause, calls: Default::default() };
        std::thread::scope(|s| {
            let h = s.spawn(|| {
                let mut results = Vec::new();
                let complete = run_merge_opts(&r, &m, &cancel, &pause, &mut |_| {}, chrono::Local::now(), &mut results, &quick_steps(150));
                (results, complete)
            });
            std::thread::sleep(Duration::from_millis(300));
            assert!(!leftovers(t.path()).is_empty(), "mientras espera, los intermedios existen");
            cancel.store(true, Ordering::SeqCst);
            let (results, complete) = h.join().unwrap();
            assert!(results.is_empty() && !complete);
        });
        assert!(leftovers(t.path()).is_empty(), "{:?}", leftovers(t.path()));
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "ni siquiera queda la carpeta");
    }

    #[test]
    fn a_failing_step_fails_the_lot_with_its_number_and_removes_every_intermediate() {
        struct FailsAt(u32, std::sync::atomic::AtomicU32);
        impl PdfMerger for FailsAt {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                let n = self.1.fetch_add(1, Ordering::SeqCst) + 1;
                FakeMerger.merge(i, o)?;
                if n == self.0 {
                    return Err(EngineError::Corrupt("roto".into()));
                }
                Ok(i.iter().map(MergeInput::selected_pages).sum())
            }
        }
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[200; 4]), job(2, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run_opts(&r, &FailsAt(3, Default::default()), &quick_steps(150));
        assert_eq!(res[0].status, LotStatus::Failed);
        let e = res[0].error.as_deref().unwrap();
        assert!(e.contains("tramo 3 de 4") && e.contains("roto"), "{e}");
        assert_eq!(res[1].status, LotStatus::Sealed, "el siguiente lote sigue");
        assert!(leftovers(t.path()).is_empty(), "{:?}", leftovers(t.path()));
    }

    #[test]
    fn a_lot_that_does_not_fit_stops_the_run_cleanly_and_keeps_what_was_sealed() {
        /// Un disco imaginario: cada consulta ve menos espacio que la anterior (lo que ya escribimos ocupa).
        struct Shrinking(std::sync::atomic::AtomicU64, u64);
        impl Space for Shrinking {
            fn free_bytes(&self, _: &Path) -> Option<u64> {
                Some(self.0.fetch_sub(self.1, Ordering::SeqCst).saturating_sub(self.1))
            }
        }
        let t = tempdir().unwrap();
        let mb = 1024 * 1024;
        // Cada lote pide 16 MB de margen; hay para dos consultas y la tercera ya no cabe.
        let r = req(t.path(), vec![job(1, &[3]), job(2, &[4]), job(3, &[5]), job(4, &[6])], Layout::Flat, Conflict::Rename);
        let o = opts_with(u32::MAX, Arc::new(Shrinking(std::sync::atomic::AtomicU64::new(40 * mb), 10 * mb)));
        let (res, _) = run_opts(&r, &FakeMerger, &o);
        let st: Vec<LotStatus> = res.iter().map(|l| l.status).collect();
        assert_eq!(st, vec![LotStatus::Sealed, LotStatus::Sealed, LotStatus::Failed, LotStatus::Failed], "{res:?}");
        assert_eq!(res[2].error_msg.as_ref().map(|e| e.code.as_str()), Some("engine.space.notEnough"));
        assert_eq!(res[3].error_msg, res[2].error_msg, "los siguientes quedan con el mismo motivo");
        assert!(leftovers(t.path()).is_empty());
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 2, "solo los dos lotes sellados");
    }

    #[test]
    fn unknown_free_space_does_not_block_anything() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run_opts(&r, &FakeMerger, &opts_with(u32::MAX, Arc::new(space::FixedSpace(None))));
        assert_eq!(res[0].status, LotStatus::Sealed);
    }

    #[test]
    fn a_destination_too_long_for_any_name_fails_every_lot_in_the_group_phase_without_writing() {
        let t = tempdir().unwrap();
        let dest = t.path().join("d".repeat(240 - t.path().to_string_lossy().len()));
        let r = req(&dest, vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        let (res, events) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Failed && l.error_msg.as_ref().is_some_and(|e| e.code == "engine.path.destTooLong")), "{res:?}");
        assert!(!dest.exists(), "no se creó nada");
        assert!(events.iter().all(|e| e.phase != "merge"), "ningún lote llegó a unirse");
    }

    #[test]
    fn a_name_too_long_for_the_path_is_shortened_with_a_hash_and_recorded() {
        let t = tempdir().unwrap();
        let dest = t.path().join("e".repeat(120));
        let mut r = req(&dest, vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.template = format!("{}_{{n}}", "L".repeat(110));
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Sealed), "{res:?}");
        let (a, b) = (res[0].file.clone().unwrap(), res[1].file.clone().unwrap());
        assert_ne!(a, b, "dos lotes que comparten el inicio no colisionan");
        assert!(a.contains('~'), "{a}");
        let w = res[0].warning_msgs.iter().find(|w| w.code == "engine.naming.shortened").expect("lo registra");
        assert!(w.params["full"].starts_with("LLLL") && w.params["short"].contains('~'));
        let out = PathBuf::from(res[0].output.clone().unwrap());
        assert!(out.to_string_lossy().encode_utf16().count() <= 240, "{}", out.display());
        // El reporte del lote lo anota en su nota.
        assert!(res[0].warning.as_deref().is_some_and(|n| n.contains('~')));
    }

    #[test]
    fn a_template_that_fails_in_one_lot_is_known_before_any_part_is_written() {
        let t = tempdir().unwrap();
        let mut second = job(2, &[4]);
        second.first = String::new();
        let mut r = req(t.path(), vec![job(1, &[3]), second], Layout::Flat, Conflict::Rename);
        r.template = "{primero}".into();
        let (res, events) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!((res[0].n, res[0].status), (1, LotStatus::Sealed));
        assert_eq!((res[1].n, res[1].status), (2, LotStatus::Failed));
        assert_eq!(res[1].error_msg.as_ref().map(|e| e.code.as_str()), Some("engine.template.emptyName"));
        // El fallo del lote 2 se informó (evento «seal») ANTES de que el lote 1 empezara a unirse.
        let failed_at = events.iter().position(|e| e.phase == "seal" && e.outcomes.iter().any(|o| o.n == 2 && o.status == LotStatus::Failed)).unwrap();
        let first_merge = events.iter().position(|e| e.phase == "merge").unwrap();
        assert!(failed_at < first_merge, "{failed_at} < {first_merge}");
    }

    #[test]
    fn grouping_announces_each_lot_with_its_final_name_including_collisions_and_existing_files() {
        let t = tempdir().unwrap();
        fs::write(t.path().join("Lote.pdf"), b"viejo").unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[4])], Layout::Flat, Conflict::Rename);
        r.template = "Lote".into();
        let (res, events) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let names: Vec<String> = events.iter().filter(|e| e.phase == "group" && e.lot > 0).filter_map(|e| e.lot_name.clone()).collect();
        assert_eq!(names, vec!["Lote (2)", "Lote (3)"], "el nombre ya lleva el sufijo que recibirá");
        assert_eq!(res.iter().filter_map(|l| l.file.clone()).collect::<Vec<_>>(), vec!["Lote (2).pdf", "Lote (3).pdf"]);
    }

    #[test]
    fn documents_that_changed_since_the_analysis_are_left_out_at_the_start_and_the_totals_are_real() {
        let t = tempdir().unwrap();
        let (mut j, p) = analyzed_job(t.path(), b"%PDF-1.4");
        let gone = MergeInput { path: t.path().join("ya-no-esta.pdf"), password: None, pages: 5, size: Some(9), modified: Some(1), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
        j.inputs.push(gone);
        let r = req(&t.path().join("out"), vec![j], Layout::Flat, Conflict::Rename);
        let (res, events) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].docs.len(), 1, "solo el documento que sigue ahí");
        assert!(res[0].warning_msgs.iter().any(|w| w.code == "engine.excluded.gone"), "{:?}", res[0].warning_msgs);
        let group = events.iter().find(|e| e.phase == "group").unwrap();
        assert_eq!(group.excluded, 1);
        let last = events.last().unwrap();
        assert_eq!((last.pages_done, last.excluded), (3, 1));
        assert!((last.pct - 1.0).abs() < 1e-9, "el 100 % es el real, sin las 5 páginas excluidas: {}", last.pct);
        let _ = p;
    }

    #[test]
    fn the_four_phases_are_announced_in_order_with_per_document_verification_events() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3, 4]), job(2, &[5])], Layout::Flat, Conflict::Rename);
        let (_, events) = run(&r, &FakeMerger, &AtomicBool::new(false));
        let mut order: Vec<&str> = events.iter().map(|e| e.phase.as_str()).collect();
        order.dedup();
        assert_eq!(&order[..4], ["analyze", "group", "merge", "seal"]);
        assert_eq!(order.last(), Some(&"seal"));
        let verify = events.iter().filter(|e| e.phase == "analyze").filter_map(|e| e.doc.as_ref()).next_back().unwrap();
        assert_eq!((verify.index, verify.total), (3, 3));
    }

    #[test]
    fn a_progress_from_an_older_engine_still_deserializes() {
        let p: Progress = serde_json::from_str(r#"{"phase":"merge","lot":1,"lotsTotal":2,"pdfsDone":0,"pagesDone":0,"lotsSealed":0,"pct":0.0}"#).unwrap();
        assert_eq!((p.doc.clone(), p.paused, p.excluded, p.lot_name.clone()), (None, false, 0, None));
        // Sin documento no viaja el campo.
        assert!(!serde_json::to_string(&p).unwrap().contains("\"doc\""));
    }

    #[cfg(windows)]
    fn mklink_junction(link: &Path, target: &Path) -> bool {
        std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output().is_ok_and(|o| o.status.success())
    }

    #[cfg(windows)]
    #[test]
    fn a_destination_that_is_a_junction_writes_in_the_real_folder() {
        let t = tempdir().unwrap();
        let real = t.path().join("real");
        fs::create_dir(&real).unwrap();
        let link = t.path().join("atajo");
        if !mklink_junction(&link, &real) {
            eprintln!("SALTADA: no se pudo crear la junction");
            return;
        }
        let r = req(&link, vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed, "{res:?}");
        assert!(real.join("Lote_001_p3.pdf").exists(), "escribe en la carpeta real");
        assert!(!res[0].output.as_deref().unwrap().contains("atajo"), "{:?}", res[0].output);
    }

    #[test]
    fn orphan_step_files_older_than_an_hour_are_removed_when_a_run_starts() {
        let t = tempdir().unwrap();
        let orphan = t.path().join("Lote_009.pdf.part.t2");
        fs::write(&orphan, b"descifrado").unwrap();
        fs::File::options().write(true).open(&orphan).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(7200)).unwrap();
        let fresh = t.path().join("Lote_008.pdf.part.t1");
        fs::write(&fresh, b"de otra instancia").unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(!orphan.exists(), "huérfano viejo");
        assert!(fresh.exists(), "uno reciente puede ser de otra instancia que une ahora");
    }

    /// Merger con marcadores de origen propios, para ver cómo se recortan al rango de una pieza.
    #[derive(Default)]
    struct WithOutline {
        marks: std::sync::Mutex<Vec<Vec<crate::engine::Bookmark>>>,
    }
    impl PdfMerger for WithOutline {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn source_outline(&self, _: &MergeInput) -> Result<Vec<crate::engine::Bookmark>, EngineError> {
            use crate::engine::Bookmark;
            let mut cap2 = Bookmark::at("Capítulo 2", 45);
            cap2.kids = vec![Bookmark::at("Sección 2.1", 46), Bookmark::at("Sección 2.2", 70)];
            Ok(vec![Bookmark::at("Capítulo 1", 3), cap2, Bookmark::at("Capítulo 3", 100)])
        }
        fn add_bookmarks(&self, _pdf: &Path, marks: &[crate::engine::Bookmark]) -> Result<(), EngineError> {
            self.marks.lock().unwrap().push(marks.to_vec());
            Ok(())
        }
    }

    fn piece_job(n: u32, name: &str, total_pages: u32, pieces: &[(u32, u32, u32)], of: u32) -> LotJob {
        let mut j = named_job(n, &[]);
        for &(k, from, to) in pieces {
            let mut i = MergeInput::plain(format!("C:/x/{name}"), None, total_pages);
            i.ranges = vec![crate::engine::PageRange { from, to }];
            i.piece = Some(crate::engine::PieceInfo { n: k, total: of, from, to, original_pages: total_pages, original_size: 0 });
            j.inputs.push(i);
        }
        j
    }

    #[test]
    fn a_piece_is_named_after_its_part_in_the_report_the_index_sheet_and_the_bookmarks() {
        let t = tempdir().unwrap();
        let mut j = piece_job(1, "informe.pdf", 120, &[(2, 41, 80)], 3);
        j.inputs.push(MergeInput::plain("C:/x/otro.pdf", None, 10));
        let mut r = req(t.path(), vec![j], Layout::Flat, Conflict::Rename);
        r.extras.index_sheet = true;
        r.bookmarks = true;
        let m = Indexing::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let docs = &res[0].docs;
        assert_eq!((docs[0].name.as_str(), docs[0].pages, docs[0].piece.map(|p| (p.n, p.total))), ("informe_parte2.pdf", 40, Some((2, 3))));
        assert_eq!(docs[0].path, "C:/x/informe.pdf", "la ruta es la del original");
        assert_eq!(docs[1].name, "otro.pdf");
        let sheets = m.sheets.lock().unwrap();
        assert_eq!(sheets[0].0.entries.iter().map(|e| e.0.as_str()).collect::<Vec<_>>(), vec!["informe_parte2", "otro"]);
        let marks = m.marks.lock().unwrap();
        assert_eq!(marks[0].iter().map(|b| b.title.as_str()).collect::<Vec<_>>(), vec!["informe_parte2", "otro"]);
    }

    #[test]
    fn a_piece_keeps_only_the_source_bookmarks_inside_its_range_and_says_so_once() {
        let t = tempdir().unwrap();
        // Piezas 2 (41-80) y 3 (81-120) en el mismo lote: la 2 conserva «Capítulo 2» con la sección 2.1; la 3 no tiene ninguno salvo «Capítulo 3».
        let r = {
            let mut r = req(t.path(), vec![piece_job(1, "informe.pdf", 120, &[(2, 41, 80), (3, 81, 120)], 3)], Layout::Flat, Conflict::Rename);
            r.bookmarks = true;
            r
        };
        let m = WithOutline::default();
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        let marks = m.marks.lock().unwrap();
        let top = &marks[0];
        assert_eq!(top[0].title, "informe_parte2");
        let kids: Vec<(&str, u32)> = top[0].kids.iter().map(|b| (b.title.as_str(), b.page)).collect();
        // Capítulo 2 (pág. 45 del original) es la 5.ª de la pieza; 2.1 (46) la 6.ª; 2.2 (70) la 30.ª; todo desplazado por el inicio de la pieza (1).
        assert_eq!(kids, vec![("Capítulo 2", 5)]);
        assert_eq!(top[0].kids[0].kids.iter().map(|b| (b.title.as_str(), b.page)).collect::<Vec<_>>(), vec![("Sección 2.1", 6), ("Sección 2.2", 30)]);
        assert_eq!(top[1].title, "informe_parte3");
        assert_eq!(top[1].page, 41);
        assert_eq!(top[1].kids.iter().map(|b| (b.title.as_str(), b.page)).collect::<Vec<_>>(), vec![("Capítulo 3", 41 + 19)]);
        let clipped = res[0].warning_msgs.iter().filter(|w| w.code == "engine.merge.outlineClipped").count();
        assert_eq!(clipped, 1, "se avisa una sola vez por lote: {:?}", res[0].warning_msgs);
    }

    #[test]
    fn a_changed_original_leaves_out_every_piece_but_says_so_once() {
        let t = tempdir().unwrap();
        let dir = t.path().join("in");
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("informe.pdf");
        fs::write(&p, b"%PDF-1.4 original").unwrap();
        let meta = fs::metadata(&p).unwrap();
        let mtime = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
        let mk = |k: u32, from: u32, to: u32, size: u64| {
            let mut i = MergeInput::plain(&p, None, 120);
            i.ranges = vec![crate::engine::PageRange { from, to }];
            i.piece = Some(crate::engine::PieceInfo { n: k, total: 3, from, to, original_pages: 120, original_size: size });
            i.size = Some(size);
            i.modified = Some(mtime);
            i
        };
        // El tamaño que vio el análisis ya no coincide: cambió.
        let stale = meta.len() + 5;
        let mut other = MergeInput::plain(dir.join("otro.pdf"), None, 3);
        fs::write(&other.path, b"x").unwrap();
        other.size = Some(1);
        other.modified = Some(fs::metadata(&other.path).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64);
        let jobs = vec![
            LotJob { n: 1, inputs: vec![mk(1, 1, 40, stale), mk(2, 41, 80, stale), other.clone()], first: String::new(), last: String::new(), folder: String::new() },
            LotJob { n: 2, inputs: vec![mk(3, 81, 120, stale)], first: String::new(), last: String::new(), folder: String::new() },
        ];
        let r = req(&t.path().join("out"), jobs, Layout::Flat, Conflict::Rename);
        let (res, prog) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed, "{:?}", res[0]);
        assert_eq!(res[0].docs.len(), 1, "solo queda el otro documento");
        assert_eq!(res[0].docs[0].name, "otro.pdf");
        let said: usize = res[0].warning_msgs.iter().filter(|w| w.code == "engine.excluded.size").count();
        assert_eq!(said, 1, "un solo aviso por el original, no uno por pieza: {:?}", res[0].warning_msgs);
        assert_eq!(res[1].status, LotStatus::Failed, "el lote con solo piezas del original cambiado falla");
        assert_eq!(prog.last().unwrap().excluded, 3, "tres piezas excluidas");
    }

    const PW: &str = "clave-e2e";

    fn spec_with(pw: &str) -> crate::engine::EncryptSpec {
        crate::engine::EncryptSpec { user: Some(pw.into()), owner: None, print: true, copy: true, modify: false, annotate: true, assemble: false }
    }

    #[test]
    fn encrypting_is_the_last_step_and_marks_the_lot_without_leaving_temporaries() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3, 2])], Layout::Flat, Conflict::Rename);
        r.bookmarks = true;
        r.post.encrypt = Some(spec_with(PW));
        let (res, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed, "{:?}", res[0].error);
        assert!(res[0].encrypted);
        assert!(fs::read(t.path().join("Lote_001_p5.pdf")).unwrap().ends_with(crate::engine::FAKE_ENCRYPTED_MARK));
        assert!(fs::read_dir(t.path()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().contains(".part")));
        let enc = ev.iter().position(|p| p.phase == "encrypt").expect("anuncia la fase de cifrado");
        assert!(ev[..enc].iter().all(|p| p.phase != "seal"), "cifrar va antes de sellar");
    }

    #[test]
    fn without_encryption_nothing_is_marked() {
        let t = tempdir().unwrap();
        let r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        let (res, ev) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert!(!res[0].encrypted);
        assert!(res[0].verified.is_none(), "con el nivel rápido no se verifica nada más");
        assert!(ev.iter().all(|p| p.phase != "encrypt" && p.phase != "verify"));
    }

    struct EncryptFails;
    impl PdfMerger for EncryptFails {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn encrypt(&self, _pdf: &Path, spec: &crate::engine::EncryptSpec, _c: &AtomicBool) -> Result<(), EngineError> {
            // Un motor descuidado que cita la clave: el lote la quita igualmente del texto.
            Err(EngineError::Corrupt(format!("falló con {}", spec.user.as_ref().unwrap().expose()).into()))
        }
    }

    #[test]
    fn a_failed_encryption_fails_the_lot_and_never_leaves_a_clear_pdf_or_the_password() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3]), job(2, &[2])], Layout::Flat, Conflict::Rename);
        r.post.encrypt = Some(spec_with(PW));
        let (res, _) = run(&r, &EncryptFails, &AtomicBool::new(false));
        assert!(res.iter().all(|l| l.status == LotStatus::Failed && !l.encrypted));
        let text = serde_json::to_string(&res).unwrap();
        assert!(!text.contains(PW), "la clave no puede salir en el resultado: {text}");
        assert!(!res[0].error.as_ref().unwrap().is_empty());
        let left: Vec<_> = fs::read_dir(t.path()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert!(left.is_empty(), "ni PDF en claro ni temporales: {left:?}");
    }

    #[test]
    fn cancelling_during_encryption_leaves_nothing_and_reports_nothing() {
        struct Cancels;
        impl PdfMerger for Cancels {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                FakeMerger.merge(i, o)
            }
            fn encrypt(&self, _p: &Path, _s: &crate::engine::EncryptSpec, _c: &AtomicBool) -> Result<(), EngineError> {
                Err(EngineError::Cancelled)
            }
        }
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.post.encrypt = Some(spec_with(PW));
        let (res, _) = run(&r, &Cancels, &AtomicBool::new(false));
        assert!(res.is_empty());
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_lot_that_does_not_pass_the_encryption_check_fails() {
        struct Lies;
        impl PdfMerger for Lies {
            fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
                FakeMerger.merge(i, o)
            }
            fn encrypt(&self, _p: &Path, _s: &crate::engine::EncryptSpec, _c: &AtomicBool) -> Result<(), EngineError> {
                Ok(()) // dice que cifró y no lo hizo
            }
        }
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.post.encrypt = Some(spec_with(PW));
        let (res, _) = run(&r, &Lies, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0);
    }

    #[test]
    fn the_debug_of_a_request_never_prints_the_password() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.post.encrypt = Some(spec_with(PW));
        assert!(!format!("{r:?}").contains(PW));
        assert!(!serde_json::to_string(&r).unwrap().contains(PW), "tampoco al serializar de vuelta");
    }

    /// Motor que falla al revisar la estructura.
    struct BrokenStructure;
    impl PdfMerger for BrokenStructure {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            FakeMerger.merge(i, o)
        }
        fn check_structure(&self, _p: &Path, _pw: Option<&str>) -> Result<Vec<String>, EngineError> {
            Err(EngineError::Corrupt("xref dañada".into()))
        }
    }

    #[test]
    fn a_lot_that_fails_the_standard_verification_is_not_sealed_and_leaves_nothing() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.post.verify = crate::engine::VerifyLevel::Standard;
        let (res, ev) = run(&r, &BrokenStructure, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert_eq!(res[0].verified, Some(LotVerified::Failed));
        assert!(res[0].error.as_ref().unwrap().contains("xref"));
        assert!(ev.iter().any(|p| p.phase == "verify"));
        assert_eq!(fs::read_dir(t.path()).unwrap().count(), 0, "ni PDF ni .part");
    }

    #[test]
    fn a_failed_verification_does_not_move_the_originals() {
        let t = tempdir().unwrap();
        let (j, src) = analyzed_job(t.path(), b"%PDF-1.7 original");
        let mut r = req(&t.path().join("out"), vec![j], Layout::Flat, Conflict::Rename);
        r.post.verify = crate::engine::VerifyLevel::Full;
        r.originals = OriginalsMode::Move;
        r.originals_dir = t.path().join("orig").to_string_lossy().into_owned();
        let (res, _) = run(&r, &BrokenStructure, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Failed);
        assert!(src.exists(), "el original no se toca si el lote no se selló");
    }

    #[test]
    fn standard_verification_without_a_second_engine_seals_as_partial_with_a_note() {
        let t = tempdir().unwrap();
        let mut r = req(t.path(), vec![job(1, &[3])], Layout::Flat, Conflict::Rename);
        r.post.verify = crate::engine::VerifyLevel::Standard;
        let (res, _) = run(&r, &FakeMerger, &AtomicBool::new(false));
        assert_eq!(res[0].status, LotStatus::Sealed);
        assert_eq!(res[0].verified, Some(LotVerified::Partial));
        assert!(!res[0].warning_msgs.is_empty());
        assert!(t.path().join("Lote_001_p3.pdf").exists());
    }

    /// Motor con peso controlado que además cifra (marca) y registra cuántas veces.
    struct EncSized {
        inner: SizedMerger,
        encrypts: std::sync::atomic::AtomicU32,
    }
    impl PdfMerger for EncSized {
        fn merge(&self, i: &[MergeInput], o: &Path) -> Result<u32, EngineError> {
            self.inner.merge(i, o)
        }
        fn encrypt(&self, pdf: &Path, spec: &crate::engine::EncryptSpec, c: &AtomicBool) -> Result<(), EngineError> {
            self.encrypts.fetch_add(1, Ordering::SeqCst);
            FakeMerger.encrypt(pdf, spec, c)
        }
        fn verify_encrypted(&self, pdf: &Path, spec: &crate::engine::EncryptSpec, pages: u32) -> Result<(), EngineError> {
            FakeMerger.verify_encrypted(pdf, spec, pages)
        }
    }

    #[test]
    fn a_recut_encrypts_every_attempt_and_every_part_comes_out_encrypted() {
        let t = tempdir().unwrap();
        let mut r = weighted(t.path(), vec![job(1, &[5, 5, 5, 5, 5, 5])], Layout::Flat, 2500);
        r.post.encrypt = Some(spec_with(PW));
        let m = EncSized { inner: SizedMerger::new(100), encrypts: Default::default() };
        let (res, _) = run(&r, &m, &AtomicBool::new(false));
        assert_eq!(res.len(), 2, "{res:?}");
        assert!(res.iter().all(|x| x.status == LotStatus::Sealed && x.encrypted), "{res:?}");
        assert!(m.encrypts.load(Ordering::SeqCst) >= 3, "el intento pesado y las dos partes se cifran");
        for x in &res {
            assert!(fs::read(t.path().join(x.file.as_ref().unwrap())).unwrap().ends_with(crate::engine::FAKE_ENCRYPTED_MARK));
        }
        assert!(files_in(t.path()).iter().all(|f| !f.contains(".part")));
    }
}
