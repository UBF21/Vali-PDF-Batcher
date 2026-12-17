use crate::i18n::Msg;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocStatus {
    Ok,
    NeedsPassword,
    WrongPassword,
    Corrupt,
    /// No se pudo abrir (en uso, sin permiso…): no es lo mismo que un PDF dañado.
    Unreadable,
    ZeroPages,
    /// Archivo solo en la nube (OneDrive «solo en línea»): leerlo lo descargaría; no se abre ni se une (spec §13).
    CloudOnly,
    /// Otro programa tiene el archivo abierto y no cedió tras los reintentos (P5): se puede reintentar la lectura sin tocarlo.
    InUse,
    /// Todas sus páginas se omiten (en blanco, spec C): no entra a ningún lote; apagar la opción lo recupera.
    AllBlank,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub pages: Option<u32>,
    pub status: DocStatus,
    /// Segundos Unix de la última modificación.
    pub modified: i64,
    /// Fecha de creación (segundos Unix); 0 si el sistema no la da.
    #[serde(default)]
    pub created: i64,
    /// Cifrado de permisos: abre sin clave pero con restricciones. Se une igualmente (spec §6.5).
    #[serde(default)]
    pub read_only: bool,
    /// Pieza generada por el modo dividir (spec B): mismo `path` que el original, `pages` y `size` ya son los de la pieza.
    #[serde(default)]
    pub piece: Option<crate::engine::PieceInfo>,
    /// Páginas del archivo que se dejan fuera de la unión (spec C: en blanco), desde 1 y ordenadas. Vacío = ninguna.
    #[serde(default)]
    pub omit_pages: Vec<u32>,
    /// Firma digital, XFA y capas (spec §17 R2): viajan como `signed`, `xfa` y `layers` al nivel del documento. Un documento guardado
    /// antes de existir estos campos (historial, sesión) los lee como `false`.
    #[serde(flatten)]
    pub features: crate::engine::DocFeatures,
}

impl DocInfo {
    /// Páginas que aporta a la unión: las del archivo menos las omitidas. En una pieza del modo dividir `pages` ya cuenta solo las suyas
    /// (las omitidas se descontaron al dividir), así que no se restan otra vez.
    pub fn effective_pages(&self) -> Option<u32> {
        let pages = self.pages?;
        Some(if self.piece.is_some() { pages } else { crate::blank::effective_count(pages, &self.omit_pages) })
    }

    /// Peso que cuenta el plan: el del archivo repartido por páginas si se omiten algunas (una pieza ya trae su estimación).
    pub fn plan_size(&self) -> u64 {
        match (self.pages, self.effective_pages(), self.piece) {
            (Some(all), Some(eff), None) if all > 0 && eff < all => {
                u64::try_from(u128::from(self.size) * u128::from(eff) / u128::from(all)).unwrap_or(self.size)
            }
            _ => self.size,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanConfig {
    pub max_pages: Option<u32>,
    pub max_bytes: Option<u64>,
    /// Porcentaje de holgura que se reserva al límite de peso (0–50).
    pub slack_percent: u8,
    /// `true` (spec §4.1): un documento «excede» solo si pesa más que el límite completo.
    /// `false`: «excede» ya con el límite reducido por la holgura.
    #[serde(default = "default_true")]
    pub exceeds_ignores_slack: bool,
    /// Modo dividir (spec B): los documentos que exceden el límite se parten por páginas en piezas. Apagado por defecto.
    #[serde(default)]
    pub split_oversized: bool,
    /// Optimizar relleno (spec A): 0 = apagado; 1–20 = cuántos documentos se miran hacia adelante para tapar el hueco del lote.
    #[serde(default)]
    pub fill_lookahead: u32,
}

/// Máximo de documentos que mira hacia adelante el modo «optimizar relleno».
pub const MAX_LOOKAHEAD: u32 = 20;

fn default_true() -> bool {
    true
}

/// Un millón de páginas por lote y 1 PiB: muy por encima de cualquier uso real y lejos de desbordar.
pub const MAX_PAGES_LIMIT: u32 = 1_000_000;
pub const MAX_BYTES_LIMIT: u64 = 1 << 50;

impl PlanConfig {
    pub fn validate(&self) -> Result<(), String> {
        if self.max_pages.is_none() && self.max_bytes.is_none() {
            return Err(Msg::new("engine.plan.needLimit").ipc());
        }
        if self.max_pages == Some(0) || self.max_bytes == Some(0) {
            return Err(Msg::new("engine.plan.limitZero").ipc());
        }
        // Topes que evitan desbordar las sumas del plan (u32 de páginas, u64 de bytes ×100).
        if self.max_pages.is_some_and(|p| p > MAX_PAGES_LIMIT) {
            return Err(Msg::new("engine.plan.pagesTooBig").with("max", MAX_PAGES_LIMIT).ipc());
        }
        if self.max_bytes.is_some_and(|b| b > MAX_BYTES_LIMIT) {
            return Err(Msg::new("engine.plan.bytesTooBig").ipc());
        }
        if self.slack_percent > 50 {
            return Err(Msg::new("engine.plan.slackTooBig").ipc());
        }
        if self.fill_lookahead > MAX_LOOKAHEAD {
            return Err(Msg::new("engine.plan.lookaheadTooBig").with("max", MAX_LOOKAHEAD).ipc());
        }
        Ok(())
    }

    pub fn effective_max_bytes(&self) -> Option<u64> {
        self.max_bytes
            .map(|b| b * (100 - u64::from(self.slack_percent)) / 100)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lot {
    pub n: u32,
    /// Índices en la lista de entrada, en orden.
    pub docs: Vec<usize>,
    pub pages: u32,
    pub est_bytes: u64,
    /// El documento (único del lote) supera por sí solo algún límite.
    pub exceeds: bool,
    /// Documentos de este lote que se adelantaron (optimizar relleno), en el orden en que se colocaron.
    #[serde(default)]
    pub advanced: Vec<Advanced>,
}

/// Un documento que el modo «optimizar relleno» adelantó para tapar el hueco de un lote.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Advanced {
    /// Índice en la lista de entrada.
    pub doc: usize,
    /// Su posición original (desde 1) entre los documentos planificados (sin contar los pendientes).
    pub from: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStats {
    pub lots: u32,
    pub pages: u32,
    /// Páginas / (lotes × límite de páginas); 0 si no hay límite de páginas.
    pub fill: f64,
    pub est_bytes: u64,
    /// Lotes por debajo del 60 % del límite de páginas (sin contar los que exceden).
    pub low: u32,
    pub exceeds: u32,
    /// Aprovechamiento del plan SIN optimizar relleno (solo con el modo encendido y límite de páginas).
    #[serde(default)]
    pub fill_before: Option<f64>,
    /// Documentos adelantados en total.
    #[serde(default)]
    pub advanced: u32,
    /// Segundos estimados de unir el plan (`merge_time.rs`; aviso de tiempo previo a unir, spec §13).
    #[serde(default)]
    pub est_seconds: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub lots: Vec<Lot>,
    pub pending: Vec<usize>,
    pub stats: PlanStats,
}
