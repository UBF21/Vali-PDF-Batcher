use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocStatus {
    Ok,
    NeedsPassword,
    WrongPassword,
    Corrupt,
    ZeroPages,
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
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanConfig {
    pub max_pages: Option<u32>,
    pub max_bytes: Option<u64>,
    /// Porcentaje de holgura que se reserva al límite de peso (0–50).
    pub slack_percent: u8,
}

impl PlanConfig {
    pub fn validate(&self) -> Result<(), String> {
        if self.max_pages.is_none() && self.max_bytes.is_none() {
            return Err("Activa al menos un límite (páginas o peso).".into());
        }
        if self.max_pages == Some(0) || self.max_bytes == Some(0) {
            return Err("Los límites deben ser mayores que cero.".into());
        }
        if self.slack_percent > 50 {
            return Err("La holgura de peso no puede superar el 50 %.".into());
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
