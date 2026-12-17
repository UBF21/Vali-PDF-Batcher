//! Comandos Tauri de la vigilancia (spec G §3.1) y el estado de la app que guarda el hilo en marcha.
use super::worker::{Event, Pace, Sink, StateEvent, Watcher};
use super::{validate, ProcessedKey, WatchConfig};
use crate::i18n::{Locale, Msg};
use serde::Serialize;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, State};

/// La vigilancia en marcha (como mucho una: spec G4).
#[derive(Default)]
pub struct Watch(Mutex<Option<Watcher>>);

impl Watch {
    fn slot(&self) -> MutexGuard<'_, Option<Watcher>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Detiene la vigilancia si la hay (al cerrar la ventana o al pedir otra).
    pub fn stop_all(&self) {
        if let Some(mut w) = self.slot().take() {
            w.stop();
        }
    }

    /// ¿Hay un hilo sondeando ahora?
    pub fn is_active(&self) -> bool {
        self.slot().as_ref().is_some_and(Watcher::is_running)
    }
}

/// Emite los eventos del hilo hacia la ventana.
struct TauriSink(AppHandle);

impl Sink for TauriSink {
    fn emit(&self, ev: Event) {
        let sent = match ev {
            Event::State(s) => self.0.emit("watch-state", s),
            Event::Batch(b) => self.0.emit("watch-batch", b),
            Event::Notice(n) => self.0.emit("watch-notice", n),
        };
        if let Err(e) = sent {
            eprintln!("vigilancia: no se pudo emitir un evento: {e}");
        }
    }
}

/// Estado para la interfaz al montar o al volver a la vista.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    pub active: bool,
    pub state: Option<StateEvent>,
}

/// Valida la configuración (spec §6) y arranca el sondeo; sustituye a una vigilancia anterior. Devuelve el estado inicial.
#[tauri::command]
pub fn watch_start(app: AppHandle, watch: State<'_, Watch>, config: WatchConfig, processed: Vec<ProcessedKey>, locale: Option<String>) -> Result<StateEvent, String> {
    let l = Locale::parse(locale.as_deref().unwrap_or("es"));
    let v = validate(&config).map_err(|m| m.to_ipc(l))?;
    let mut slot = watch.slot();
    if let Some(mut old) = slot.take() {
        old.stop();
    }
    let w = Watcher::spawn(&v, &processed, Arc::new(TauriSink(app)), Pace::default());
    let state = w.state();
    *slot = Some(w);
    Ok(state)
}

/// Detiene la vigilancia; la carpeta queda intacta. El hilo termina en menos de 3 s (criterio 7).
#[tauri::command]
pub fn watch_stop(watch: State<'_, Watch>) {
    watch.stop_all();
}

/// Acuse de un conjunto entregado: lo procesado no se vuelve a tomar y lo fallido se reintenta (tres veces como mucho). Devuelve las
/// rutas que agotaron sus reintentos.
#[tauri::command]
pub fn watch_ack(watch: State<'_, Watch>, run_id: String, processed: Vec<ProcessedKey>, failed: Vec<String>) -> Result<Vec<String>, String> {
    let slot = watch.slot();
    let w = slot.as_ref().ok_or_else(|| Msg::new("engine.watch.notRunning").ipc())?;
    w.ack(&run_id, &processed, &failed).ok_or_else(|| Msg::new("engine.watch.staleRun").ipc())
}

/// ¿Está activa y en qué estado? (Tras una pausa por carpeta desaparecida: inactiva, con el último estado y su motivo.)
#[tauri::command]
pub fn watch_status(watch: State<'_, Watch>) -> WatchStatus {
    let slot = watch.slot();
    WatchStatus { active: slot.as_ref().is_some_and(Watcher::is_running), state: slot.as_ref().map(Watcher::state) }
}
