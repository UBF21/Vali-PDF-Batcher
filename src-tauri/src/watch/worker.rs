//! Hilo de sondeo de la carpeta vigilada (spec G §3.1): cada 2 s recorre la carpeta, actualiza el `Tracker`, prueba los archivos que
//! cumplieron la espera y entrega el conjunto listo. Habla con el exterior solo por un `Sink` (la app emite eventos Tauri; las pruebas
//! los guardan), así el hilo se prueba con una carpeta real sin Tauri.
//!
//! Si la carpeta desaparece o deja de poder leerse (se borró, se desconectó el USB) el hilo **se pausa**: avisa con el motivo y
//! termina; nada se pierde y se reanuda con «Vigilar ahora».
use super::listing::{self, Listing};
use super::tracker::{Phase, Seen, Status, Tracker};
use super::{ProcessedKey, Rules, Validated, MAX_ENTRIES, POLL};
use crate::i18n::Msg;
use crate::retry::WaitBudget;
use crate::throttle::Throttle;
use serde::Serialize;
use std::any::Any;
use std::collections::HashSet;
use std::panic::AssertUnwindSafe;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Estado en vivo (evento `watch-state`).
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StateEvent {
    /// `idle`, `settling`, `waiting`, `ready` (conjunto entregado), `paused` (el hilo terminó por un motivo) o `stopped`.
    pub phase: String,
    pub folder: String,
    pub docs: u32,
    pub stable: u32,
    pub min_docs: u32,
    pub secs_left: Option<u32>,
    /// Motivo de la pausa, con código (la interfaz lo traduce).
    pub reason: Option<Msg>,
}

/// Conjunto listo (evento `watch-batch`): su identidad y la instantánea de cada archivo.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BatchEvent {
    pub run_id: String,
    pub files: Vec<ProcessedKey>,
}

/// Aviso único (evento `watch-notice`): `cloudOnly` (PDFs solo en la nube, se ignoran) u `overflow` (tope de entradas por pasada).
/// Los archivos que agotan sus reintentos los devuelve el acuse (`watch_ack`).
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoticeEvent {
    pub kind: String,
    pub paths: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    State(StateEvent),
    Batch(BatchEvent),
    Notice(NoticeEvent),
}

/// Destino de los eventos del hilo.
pub trait Sink: Send + Sync + 'static {
    fn emit(&self, ev: Event);
}

/// Ritmo del sondeo: 2 s en la app; las pruebas lo acortan.
#[derive(Clone, Copy, Debug)]
pub struct Pace {
    pub poll: Duration,
    pub max_entries: usize,
}

impl Default for Pace {
    fn default() -> Self {
        Self { poll: POLL, max_entries: MAX_ENTRIES }
    }
}

struct Shared {
    tracker: Tracker,
    last: StateEvent,
    seq: u64,
}

/// Lo que el hilo necesita.
struct Ctx {
    folder: PathBuf,
    recursive: bool,
    min_docs: u32,
    pace: Pace,
    stop: Arc<AtomicBool>,
    shared: Arc<Mutex<Shared>>,
    sink: Arc<dyn Sink>,
    cloud_warned: HashSet<String>,
    overflow_warned: bool,
    gate: Throttle,
}

/// Vigilancia en marcha: el hilo y cómo detenerlo.
pub struct Watcher {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
    shared: Arc<Mutex<Shared>>,
}

fn lock(m: &Mutex<Shared>) -> MutexGuard<'_, Shared> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Idle => "idle",
        Phase::Settling => "settling",
        Phase::Waiting => "waiting",
        Phase::Ready => "ready",
    }
}

fn state_of(folder: &str, min_docs: u32, s: Status) -> StateEvent {
    StateEvent { phase: phase_name(s.phase).into(), folder: folder.into(), docs: s.docs, stable: s.stable, min_docs, secs_left: s.secs_left, reason: None }
}

fn key_of(s: &Seen) -> ProcessedKey {
    ProcessedKey { path: s.path.to_string_lossy().into_owned(), size: s.size, mtime: s.mtime() }
}

impl Watcher {
    /// Arranca el hilo de sondeo sobre una configuración ya validada. `ignore`: huellas ya procesadas.
    pub fn spawn(v: &Validated, ignore: &[ProcessedKey], sink: Arc<dyn Sink>, pace: Pace) -> Self {
        let Rules { min_docs, .. } = v.rules;
        let folder_text = v.folder.to_string_lossy().into_owned();
        let first = state_of(&folder_text, min_docs, Status { phase: Phase::Idle, docs: 0, stable: 0, secs_left: None });
        let shared = Arc::new(Mutex::new(Shared { tracker: Tracker::new(v.rules, ignore), last: first, seq: 0 }));
        let stop = Arc::new(AtomicBool::new(false));
        let ctx = Ctx {
            folder: v.folder.clone(),
            recursive: v.recursive,
            min_docs,
            pace,
            stop: Arc::clone(&stop),
            shared: Arc::clone(&shared),
            sink,
            cloud_warned: HashSet::new(),
            overflow_warned: false,
            gate: Throttle::new(2),
        };
        let handle = std::thread::spawn(move || run(ctx));
        Self { stop, handle: Some(handle), shared }
    }

    /// Detiene el hilo y espera a que termine (como mucho lo que dura una prueba de lectura: ≤ 2 s).
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(h) = self.handle.take() {
            if h.join().is_err() {
                eprintln!("vigilancia: el hilo de sondeo terminó con un pánico");
            }
        }
    }

    /// ¿Sigue sondeando? (Falso tras `stop` o si se pausó solo.)
    pub fn is_running(&self) -> bool {
        self.handle.as_ref().is_some_and(|h| !h.is_finished())
    }

    /// Último estado emitido.
    pub fn state(&self) -> StateEvent {
        lock(&self.shared).last.clone()
    }

    /// Acuse de un conjunto entregado (ver `Tracker::ack`). `None` si no es el conjunto pendiente.
    pub fn ack(&self, run_id: &str, processed: &[ProcessedKey], failed: &[String]) -> Option<Vec<String>> {
        lock(&self.shared).tracker.ack(Instant::now(), run_id, processed, failed)
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Hilo de sondeo: si algo dentro entra en pánico no muere en silencio, se pausa avisando con un motivo de error interno.
fn run(mut ctx: Ctx) {
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| poll_loop(&mut ctx)));
    if let Err(payload) = outcome {
        let detail = panic_detail(payload.as_ref());
        eprintln!("vigilancia: el hilo de sondeo entró en pánico: {detail}");
        // Si avisar también falla, al menos queda el registro de arriba: el hilo no debe morir con un segundo pánico.
        let told = std::panic::catch_unwind(AssertUnwindSafe(|| pause(&ctx, Msg::new("engine.watch.internal").with("detail", detail))));
        if told.is_err() {
            eprintln!("vigilancia: tampoco se pudo avisar de la pausa por error interno");
        }
    }
}

fn poll_loop(ctx: &mut Ctx) {
    while !ctx.stop.load(Ordering::SeqCst) {
        if let Err(reason) = tick(ctx, Instant::now()) {
            pause(ctx, reason);
            return;
        }
        sleep_unless_stopped(&ctx.stop, ctx.pace.poll);
    }
}

/// Texto del pánico (el mensaje con el que se lanzó, si era texto).
fn panic_detail(payload: &(dyn Any + Send)) -> String {
    payload.downcast_ref::<&str>().map(|s| (*s).to_owned()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_else(|| "sin detalle".to_owned())
}

fn sleep_unless_stopped(stop: &AtomicBool, total: Duration) {
    let end = Instant::now() + total;
    while !stop.load(Ordering::SeqCst) {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return;
        }
        std::thread::sleep(left.min(Duration::from_millis(100)));
    }
}

/// La vigilancia se detiene sola: estado `paused` con el motivo.
fn pause(ctx: &Ctx, reason: Msg) {
    let mut sh = lock(&ctx.shared);
    sh.last.phase = "paused".into();
    sh.last.secs_left = None;
    sh.last.reason = Some(reason);
    let ev = sh.last.clone();
    drop(sh);
    ctx.sink.emit(Event::State(ev));
}

fn unreadable(e: &std::io::Error) -> Msg {
    Msg::new("engine.watch.unreadable").with("detail", e)
}

/// La carpeta debe seguir existiendo: «ya no existe» solo si de verdad no está (o dejó de ser carpeta); cualquier otro error conserva su detalle.
fn check_folder(folder: &Path) -> Result<(), Msg> {
    match std::fs::metadata(folder) {
        Ok(m) if m.is_dir() => Ok(()),
        Ok(_) => Err(Msg::new("engine.watch.folderGone")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Msg::new("engine.watch.folderGone")),
        Err(e) => Err(unreadable(&e)),
    }
}

/// Una pasada. `Err` con el motivo si hay que pausar (carpeta desaparecida o ilegible).
fn tick(ctx: &mut Ctx, now: Instant) -> Result<(), Msg> {
    check_folder(&ctx.folder)?;
    let listing = listing::list(&ctx.folder, ctx.recursive, ctx.pace.max_entries, &ctx.stop).map_err(|e| unreadable(&e))?;
    notices(ctx, &listing);
    let to_probe = {
        let mut sh = lock(&ctx.shared);
        sh.tracker.observe(now, &listing.files);
        sh.tracker.to_probe(now)
    };
    probe_all(ctx, now, to_probe);
    deliver(ctx, now);
    Ok(())
}

/// Prueba de lectura de lo que cumplió la espera, sin retener el estado (un acuse no espera a los reintentos).
fn probe_all(ctx: &Ctx, now: Instant, to_probe: Vec<Seen>) {
    let budget = WaitBudget::new(ctx.pace.poll);
    let results: Vec<_> = to_probe.into_iter().map(|s| (s.key.clone(), listing::probe(&s, &ctx.folder, &budget, &ctx.stop))).collect();
    let mut sh = lock(&ctx.shared);
    for (k, r) in results {
        sh.tracker.probed(now, &k, r);
    }
}

/// Entrega el conjunto listo (si lo hay) y emite el estado si cambió.
fn deliver(ctx: &mut Ctx, now: Instant) {
    let mut sh = lock(&ctx.shared);
    sh.seq += 1;
    let run_id = format!("watch-{}-{}", chrono::Local::now().timestamp_millis(), sh.seq);
    let batch = sh.tracker.take_ready(now, &run_id).map(|files| BatchEvent { run_id, files: files.iter().map(key_of).collect() });
    let next = state_of(&sh.last.folder, ctx.min_docs, sh.tracker.status(now));
    let changed = next != sh.last;
    let important = next.phase != sh.last.phase;
    sh.last = next.clone();
    drop(sh);
    if let Some(b) = batch {
        ctx.sink.emit(Event::Batch(b));
    }
    if changed && ctx.gate.allow(now, important) {
        ctx.sink.emit(Event::State(next));
    }
}

/// Avisos únicos: PDFs solo en la nube (una vez por archivo) y tope de entradas (una vez por vigilancia).
fn notices(ctx: &mut Ctx, l: &Listing) {
    let fresh: Vec<String> = l.cloud_only.iter().map(|p| p.to_string_lossy().into_owned()).filter(|p| ctx.cloud_warned.insert(crate::scan::dedup_key(p))).collect();
    if !fresh.is_empty() {
        ctx.sink.emit(Event::Notice(NoticeEvent { kind: "cloudOnly".into(), paths: fresh }));
    }
    if l.overflow && !ctx.overflow_warned {
        ctx.overflow_warned = true;
        ctx.sink.emit(Event::Notice(NoticeEvent { kind: "overflow".into(), paths: Vec::new() }));
    }
}

#[cfg(test)]
#[path = "worker_tests.rs"]
mod tests;
