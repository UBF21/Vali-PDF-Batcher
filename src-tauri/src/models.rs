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
}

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
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub lots: Vec<Lot>,
    pub pending: Vec<usize>,
    pub stats: PlanStats,
}
