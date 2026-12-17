//! Lógica pura de la vigilancia (spec G §2.2): qué archivos están estables y cuándo un conjunto está listo. Sin E/S y con el reloj
//! inyectado (`now`), para probarla con tiempo simulado.
//!
//! Un archivo está **estable** si (1) se vio al menos dos veces con el mismo tamaño y fecha (un salto largo del reloj, como una
//! suspensión, no cuenta sin una observación nueva), (2) lleva `quiet` sin cambiar y (3) la prueba de lectura (que hace quien observa)
//! confirmó que se puede abrir sin que otro programa lo esté escribiendo. Un conjunto está **listo** si no hay ningún inestable y hay
//! `min_docs` estables, o al menos uno estable y venció el temporizador desde el primero detectado.
use super::{ProcessedKey, Rules, MAX_ATTEMPTS};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// Un archivo tal como se ve en una pasada. `key` es la ruta normalizada (sin distinguir mayúsculas); `mtime_ns` detecta cambios
/// finos y `mtime` (segundos) forma la huella, igual que `DocInfo.modified`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    pub key: String,
    pub path: PathBuf,
    pub size: u64,
    pub mtime_ns: i128,
}

impl Seen {
    pub fn mtime(&self) -> i64 {
        i64::try_from(self.mtime_ns.div_euclid(1_000_000_000)).unwrap_or(0)
    }

    fn fingerprint(&self) -> Fingerprint {
        (self.key.clone(), self.size, self.mtime())
    }
}

type Fingerprint = (String, u64, i64);

/// Resultado de probar si un archivo estable se puede tomar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Probe {
    /// Se abre para lectura sin bloqueo de escritura y es un PDF.
    Ready,
    /// Otro programa lo tiene abierto (o no se pudo abrir ahora): vuelve a esperar `quiet`.
    Busy,
    /// No es un PDF (sin `%PDF-`) o su canónico sale de la carpeta: se ignora mientras no cambie.
    Reject,
    /// Al abrirlo, su tamaño o fecha reales no son los del listado: Windows actualiza el listado de la carpeta con retraso mientras
    /// otro programa escribe. Cuenta como un cambio (vuelve a esperar `quiet`) y la instantánea pasa a ser la real.
    Changed { size: u64, mtime_ns: i128 },
}

#[derive(Clone, Debug)]
struct Entry {
    seen: Seen,
    first_seen: Instant,
    changed_at: Instant,
    /// Observaciones seguidas con los mismos valores tras el último cambio.
    repeats: u32,
    probed: bool,
}

/// Fase visible del sondeo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Sin documentos por unir.
    Idle,
    /// Hay documentos que aún cambian o no se pudieron leer.
    Settling,
    /// Todo estable, pero faltan documentos para el mínimo (y el temporizador no venció o está apagado).
    Waiting,
    /// Se entregó un conjunto a la interfaz y se espera su acuse.
    Ready,
}

/// Lo que la interfaz muestra en vivo.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Status {
    pub phase: Phase,
    /// Documentos detectados pendientes de unir (sin los entregados).
    pub docs: u32,
    pub stable: u32,
    /// Segundos que faltan para la siguiente decisión (estabilizarse o el temporizador); `None` si no hay plazo.
    pub secs_left: Option<u32>,
}

/// Conjunto entregado y aún sin acuse.
#[derive(Clone, Debug)]
struct Held {
    run_id: String,
    keys: Vec<String>,
}

/// Estado de la vigilancia de una carpeta.
#[derive(Debug)]
pub struct Tracker {
    rules: Rules,
    files: BTreeMap<String, Entry>,
    /// Huellas que no se vuelven a tomar: procesados, rechazados y los que agotaron sus reintentos.
    ignored: HashSet<Fingerprint>,
    failures: HashMap<String, u32>,
    held: Option<Held>,
}

/// Tiempo restante de `total` desde `since`, redondeado hacia arriba a segundos.
fn secs_until(now: Instant, since: Instant, total: Duration) -> u32 {
    let left = total.saturating_sub(now.saturating_duration_since(since));
    u32::try_from(left.as_millis().div_ceil(1000)).unwrap_or(u32::MAX)
}

impl Tracker {
    pub fn new(rules: Rules, ignore: &[ProcessedKey]) -> Self {
        let ignored = ignore.iter().map(|k| (crate::scan::dedup_key(&k.path), k.size, k.mtime)).collect();
        Self { rules, files: BTreeMap::new(), ignored, failures: HashMap::new(), held: None }
    }

    /// Una pasada: añade lo nuevo, reinicia el plazo de lo que cambió y olvida lo que ya no está (se borró o se movió).
    pub fn observe(&mut self, now: Instant, seen: &[Seen]) {
        let present: HashSet<&str> = seen.iter().map(|s| s.key.as_str()).collect();
        self.files.retain(|k, _| present.contains(k.as_str()));
        for s in seen {
            if self.ignored.contains(&s.fingerprint()) {
                self.files.remove(&s.key);
                continue;
            }
            self.observe_one(now, s);
        }
    }

    fn observe_one(&mut self, now: Instant, s: &Seen) {
        match self.files.get_mut(&s.key) {
            None => {
                self.files.insert(s.key.clone(), Entry { seen: s.clone(), first_seen: now, changed_at: now, repeats: 0, probed: false });
            }
            Some(e) if e.seen.size != s.size || e.seen.mtime_ns != s.mtime_ns => {
                e.seen = s.clone();
                e.changed_at = now;
                e.repeats = 0;
                e.probed = false;
            }
            Some(e) => e.repeats += 1,
        }
    }

    fn is_held(&self, key: &str) -> bool {
        self.held.as_ref().is_some_and(|h| h.keys.iter().any(|k| k == key))
    }

    fn quiet_enough(&self, now: Instant, e: &Entry) -> bool {
        e.repeats >= 1 && now.saturating_duration_since(e.changed_at) >= self.rules.quiet
    }

    /// Archivos que ya cumplen la espera y aún no se probaron: quien observa los abre y llama a `probed`.
    pub fn to_probe(&self, now: Instant) -> Vec<Seen> {
        self.pending().filter(|e| !e.probed && self.quiet_enough(now, e)).map(|e| e.seen.clone()).collect()
    }

    /// Resultado de la prueba de lectura de un archivo.
    pub fn probed(&mut self, now: Instant, key: &str, probe: Probe) {
        let Some(e) = self.files.get_mut(key) else { return };
        match probe {
            Probe::Ready => e.probed = true,
            Probe::Busy => {
                e.changed_at = now;
                e.repeats = 0;
            }
            Probe::Changed { size, mtime_ns } => {
                e.seen.size = size;
                e.seen.mtime_ns = mtime_ns;
                e.changed_at = now;
                e.repeats = 0;
            }
            Probe::Reject => {
                let fp = e.seen.fingerprint();
                self.files.remove(key);
                self.ignored.insert(fp);
            }
        }
    }

    fn pending(&self) -> impl Iterator<Item = &Entry> {
        self.files.values().filter(|e| !self.is_held(&e.seen.key))
    }

    fn is_stable(&self, now: Instant, e: &Entry) -> bool {
        e.probed && self.quiet_enough(now, e)
    }

    /// ¿Venció el temporizador desde el primer documento detectado?
    fn timer_due(&self, now: Instant) -> bool {
        let first = self.pending().map(|e| e.first_seen).min();
        matches!((self.rules.max_wait, first), (Some(w), Some(f)) if now.saturating_duration_since(f) >= w)
    }

    fn counts(&self, now: Instant) -> (u32, u32) {
        let docs = self.pending().count();
        let stable = self.pending().filter(|e| self.is_stable(now, e)).count();
        (u32::try_from(docs).unwrap_or(u32::MAX), u32::try_from(stable).unwrap_or(u32::MAX))
    }

    /// ¿Hay un conjunto listo? Nunca con un inestable (el temporizador no fuerza un archivo a medias) ni con otro sin acuse.
    pub fn is_ready(&self, now: Instant) -> bool {
        let (docs, stable) = self.counts(now);
        self.held.is_none() && docs > 0 && stable == docs && (stable >= self.rules.min_docs || self.timer_due(now))
    }

    /// Si hay un conjunto listo, lo entrega (queda retenido hasta `ack`) con su instantánea de tamaño y fecha.
    pub fn take_ready(&mut self, now: Instant, run_id: &str) -> Option<Vec<Seen>> {
        if !self.is_ready(now) {
            return None;
        }
        let files: Vec<Seen> = self.pending().map(|e| e.seen.clone()).collect();
        self.held = Some(Held { run_id: run_id.to_owned(), keys: files.iter().map(|s| s.key.clone()).collect() });
        Some(files)
    }

    /// El identificador del conjunto entregado y sin acuse, si lo hay.
    pub fn held_run(&self) -> Option<&str> {
        self.held.as_ref().map(|h| h.run_id.as_str())
    }

    /// Acuse de la interfaz: lo procesado no se vuelve a tomar; lo fallido espera otra vez `quiet` y, a los `MAX_ATTEMPTS` fallos,
    /// queda en pausa (se devuelven sus rutas para avisar). Lo demás del conjunto vuelve a estar disponible. Un acuse de otra corrida
    /// se rechaza con `None`.
    pub fn ack(&mut self, now: Instant, run_id: &str, processed: &[ProcessedKey], failed: &[String]) -> Option<Vec<String>> {
        if self.held_run() != Some(run_id) {
            return None;
        }
        self.held = None;
        for k in processed {
            self.ignored.insert((crate::scan::dedup_key(&k.path), k.size, k.mtime));
        }
        let mut given_up = Vec::new();
        for path in failed {
            if self.fail_one(now, path) {
                given_up.push(path.clone());
            }
        }
        self.files.retain(|_, e| !self.ignored.contains(&e.seen.fingerprint()));
        Some(given_up)
    }

    /// Un fallo más para `path`; `true` si agotó sus reintentos (pasa a ignorarse con la huella actual).
    fn fail_one(&mut self, now: Instant, path: &str) -> bool {
        let key = crate::scan::dedup_key(path);
        let n = self.failures.entry(key.clone()).or_insert(0);
        *n += 1;
        let exhausted = *n >= MAX_ATTEMPTS;
        if let Some(e) = self.files.get_mut(&key) {
            e.changed_at = now;
            e.repeats = 0;
            e.probed = false;
            if exhausted {
                self.ignored.insert(e.seen.fingerprint());
            }
        }
        exhausted
    }

    /// Fase, recuento y plazo para la interfaz.
    pub fn status(&self, now: Instant) -> Status {
        let (docs, stable) = self.counts(now);
        if self.held.is_some() {
            return Status { phase: Phase::Ready, docs, stable, secs_left: None };
        }
        if docs == 0 {
            return Status { phase: Phase::Idle, docs, stable, secs_left: None };
        }
        if stable < docs {
            let left = self.pending().filter(|e| !self.is_stable(now, e)).map(|e| secs_until(now, e.changed_at, self.rules.quiet)).max();
            return Status { phase: Phase::Settling, docs, stable, secs_left: left };
        }
        let first = self.pending().map(|e| e.first_seen).min();
        let left = self.rules.max_wait.zip(first).map(|(w, f)| secs_until(now, f, w));
        Status { phase: Phase::Waiting, docs, stable, secs_left: left }
    }
}

#[cfg(test)]
#[path = "tracker_tests.rs"]
mod tests;
