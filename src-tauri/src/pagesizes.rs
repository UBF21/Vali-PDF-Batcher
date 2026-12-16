//! Tamaños de página de un documento para la vista previa «se ajustarán N de M» de la normalización (spec F §3.3). Solo cajas, vía
//! PDFium. El resultado se guarda por `(ruta, tamaño, fecha de modificación)` con un tope de entradas: la vista previa se recalcula
//! cada vez que la persona toca una opción y no debe releer los mismos documentos. Es informativo: la normalización real no lo usa.
use crate::engine::{EngineError, PdfReader};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

/// Documentos cuyos tamaños se recuerdan a la vez (un documento de 1 000 páginas son ~8 KB: unos cientos de KB en total).
pub const MAX_ENTRIES: usize = 256;

type Key = (PathBuf, u64, i64);
type Sizes = Arc<Vec<(f32, f32)>>;

#[derive(Default)]
struct Inner {
    map: HashMap<Key, Sizes>,
    /// Orden de llegada, para expulsar el más antiguo.
    order: VecDeque<Key>,
}

/// Caché de tamaños de página con tope.
pub struct SizeCache {
    inner: Mutex<Inner>,
    cap: usize,
}

impl Default for SizeCache {
    fn default() -> Self {
        Self::new(MAX_ENTRIES)
    }
}

impl SizeCache {
    pub fn new(cap: usize) -> Self {
        Self { inner: Mutex::new(Inner::default()), cap: cap.max(1) }
    }

    /// Entradas guardadas.
    pub fn len(&self) -> usize {
        self.inner.lock().map_or(0, |i| i.map.len())
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    fn get(&self, key: &Key) -> Option<Sizes> {
        self.inner.lock().ok()?.map.get(key).cloned()
    }

    fn put(&self, key: Key, sizes: Sizes) {
        let Ok(mut inner) = self.inner.lock() else { return };
        if inner.map.insert(key.clone(), sizes).is_none() {
            inner.order.push_back(key);
        }
        while inner.map.len() > self.cap {
            let Some(oldest) = inner.order.pop_front() else { break };
            inner.map.remove(&oldest);
        }
    }
}

/// `(ruta, bytes, segundos de modificación)` del archivo; `None` si no se puede leer (entonces no se usa la caché).
fn key_of(path: &Path) -> Option<Key> {
    let meta = std::fs::metadata(path).ok()?;
    let since = meta.modified().ok()?.duration_since(UNIX_EPOCH);
    let secs = since.map_or_else(|e| -i64::try_from(e.duration().as_secs()).unwrap_or(0), |d| i64::try_from(d.as_secs()).unwrap_or(0));
    Some((path.to_path_buf(), meta.len(), secs))
}

/// Tamaño `(ancho, alto)` en pt de cada página de `path`. Con contraseña no se usa la caché (como las miniaturas): el contenido
/// descifrado nunca se guarda más allá de la llamada.
pub fn page_sizes(reader: &dyn PdfReader, cache: &SizeCache, path: &Path, password: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
    let key = key_of(path).filter(|_| password.is_none());
    if let Some(hit) = key.as_ref().and_then(|k| cache.get(k)) {
        return Ok(hit.as_ref().clone());
    }
    let sizes = reader.page_sizes(path, password)?;
    if let Some(k) = key {
        cache.put(k, Arc::new(sizes.clone()));
    }
    Ok(sizes)
}

#[cfg(test)]
#[path = "pagesizes_tests.rs"]
mod tests;
