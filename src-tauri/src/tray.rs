//! Bandeja del sistema (opcional): icono con menú «Abrir» / «Salir» y ajuste «Mantener en la bandeja al cerrar».
//!
//! La lógica de decisión es pura (`close_action`, `exit_action`, `labels`) y está probada; el resto solo conecta con Tauri.
//! Con el ajuste apagado (por defecto) NO existe icono y la X cierra la app como siempre. Con el ajuste encendido y el icono
//! creado, la X oculta la ventana (una unión en curso sigue). «Salir» respeta la cancelación segura: con una unión en curso no
//! cierra, vuelve a mostrar la ventana y la interfaz pregunta (la misma pregunta que al cerrar con la X).
use crate::i18n::{self, Locale};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window};

pub const TRAY_ID: &str = "main-tray";
const ITEM_OPEN: &str = "tray-open";
const ITEM_EXIT: &str = "tray-exit";
/// Evento hacia la interfaz: se pidió «Salir» desde la bandeja con una unión en curso.
pub const EXIT_EVENT: &str = "tray-exit-requested";

/// Qué hace la X de la ventana.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseAction {
    /// Sigue el camino de siempre (la interfaz pregunta si hay una unión en curso).
    Proceed,
    /// Se oculta la ventana a la bandeja; la app y la unión siguen.
    HideToTray,
}

/// Solo se oculta si el ajuste está encendido Y el icono existe: sin icono no habría forma de volver a abrir la ventana.
pub fn close_action(keep_in_tray: bool, tray_active: bool) -> CloseAction {
    if keep_in_tray && tray_active {
        CloseAction::HideToTray
    } else {
        CloseAction::Proceed
    }
}

/// Qué hace «Salir» de la bandeja.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExitAction {
    ExitNow,
    /// Hay una unión en curso: se muestra la ventana y se pregunta antes (cancelación segura).
    AskFirst,
}

pub fn exit_action(merge_running: bool) -> ExitAction {
    if merge_running {
        ExitAction::AskFirst
    } else {
        ExitAction::ExitNow
    }
}

/// Textos de la bandeja en un idioma.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Labels {
    pub open: String,
    pub exit: String,
    pub tooltip: String,
}

pub fn labels(l: Locale) -> Labels {
    let none = BTreeMap::new();
    Labels { open: i18n::text(l, "engine.tray.open", &none), exit: i18n::text(l, "engine.tray.exit", &none), tooltip: i18n::text(l, "engine.tray.tooltip", &none) }
}

/// Ajuste y idioma vigentes del lado Rust (los fija la interfaz con `set_tray_prefs`).
#[derive(Default)]
pub struct TrayState {
    keep: AtomicBool,
    locale: Mutex<Locale>,
}

/// Estado que ve la interfaz.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayStatus {
    /// Valor del ajuste «Mantener en la bandeja al cerrar» que conoce Rust.
    pub keep: bool,
    /// ¿Existe el icono en la bandeja?
    pub active: bool,
    /// ¿Está visible la ventana principal?
    pub visible: bool,
    /// Idioma vigente de los textos de la bandeja y los textos aplicados (para comprobar que siguen al idioma).
    pub locale: String,
    pub labels: Labels,
}

pub fn is_active(app: &AppHandle) -> bool {
    app.tray_by_id(TRAY_ID).is_some()
}

pub fn status(app: &AppHandle) -> TrayStatus {
    let keep = app.state::<TrayState>().keep.load(Ordering::SeqCst);
    let visible = app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false);
    let locale = *app.state::<TrayState>().locale.lock().unwrap_or_else(|p| p.into_inner());
    TrayStatus { keep, active: is_active(app), visible, locale: locale.code().to_owned(), labels: labels(locale) }
}

fn build_menu(app: &AppHandle, l: &Labels) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, ITEM_OPEN, &l.open, true, None::<&str>)?;
    let exit = MenuItem::with_id(app, ITEM_EXIT, &l.exit, true, None::<&str>)?;
    Menu::with_items(app, &[&open, &exit])
}

/// Muestra la ventana principal, la saca de minimizada y le da el foco.
pub fn restore_window(app: &AppHandle) {
    let Some(w) = app.get_webview_window("main") else { return };
    for r in [w.show(), w.unminimize(), w.set_focus()] {
        if let Err(e) = r {
            eprintln!("bandeja: no se pudo restaurar la ventana: {e}");
        }
    }
}

/// «Salir» de la bandeja: cierra la app o, con una unión en curso o una carpeta vigilada activa, pide a la interfaz que pregunte.
pub fn request_exit(app: &AppHandle) {
    let running = app.state::<crate::Runner>().running.load(Ordering::SeqCst);
    let watching = app.state::<crate::watch::commands::Watch>().is_active();
    match exit_action(running || watching) {
        ExitAction::ExitNow => app.exit(0),
        ExitAction::AskFirst => {
            restore_window(app);
            if let Err(e) = app.emit(EXIT_EVENT, ()) {
                eprintln!("bandeja: no se pudo avisar a la interfaz: {e}");
            }
        }
    }
}

/// Lo que hace cada opción del menú (el menú del sistema y `tray_activate` llaman a esto).
pub fn run_item(app: &AppHandle, id: &str) {
    match id {
        ITEM_OPEN => restore_window(app),
        ITEM_EXIT => request_exit(app),
        _ => {}
    }
}

fn create(app: &AppHandle, l: &Labels) -> Result<(), String> {
    let menu = build_menu(app, l).map_err(|e| e.to_string())?;
    let mut b = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(&l.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| run_item(app, ev.id().as_ref()))
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                restore_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app).map(|_| ()).map_err(|e| e.to_string())
}

/// Aplica el ajuste y el idioma: crea, actualiza (textos) o quita el icono. Devuelve el estado resultante.
pub fn sync(app: &AppHandle, keep: bool, locale: Locale) -> Result<TrayStatus, String> {
    let st = app.state::<TrayState>();
    st.keep.store(keep, Ordering::SeqCst);
    *st.locale.lock().unwrap_or_else(|p| p.into_inner()) = locale;
    let l = labels(locale);
    if keep {
        match app.tray_by_id(TRAY_ID) {
            Some(t) => {
                let menu = build_menu(app, &l).map_err(|e| e.to_string())?;
                t.set_menu(Some(menu)).map_err(|e| e.to_string())?;
                t.set_tooltip(Some(&l.tooltip)).map_err(|e| e.to_string())?;
            }
            None => create(app, &l)?,
        }
    } else {
        // Sin icono no hay forma de volver: si la ventana quedó oculta, se muestra antes de quitarlo.
        restore_window(app);
        let _ = app.remove_tray_by_id(TRAY_ID);
    }
    Ok(status(app))
}

/// La X de la ventana principal: oculta a la bandeja o deja seguir el cierre.
pub fn on_close_requested(window: &Window, api: &tauri::CloseRequestApi) {
    let app = window.app_handle();
    let keep = app.state::<TrayState>().keep.load(Ordering::SeqCst);
    if close_action(keep, is_active(app)) == CloseAction::HideToTray {
        api.prevent_close();
        if let Err(e) = window.hide() {
            eprintln!("bandeja: no se pudo ocultar la ventana: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_x_solo_oculta_con_el_ajuste_y_el_icono() {
        assert_eq!(close_action(true, true), CloseAction::HideToTray);
        assert_eq!(close_action(true, false), CloseAction::Proceed, "sin icono no se puede volver: se cierra");
        assert_eq!(close_action(false, true), CloseAction::Proceed);
        assert_eq!(close_action(false, false), CloseAction::Proceed, "por defecto la X cierra");
    }

    #[test]
    fn salir_con_union_en_curso_pregunta_antes() {
        assert_eq!(exit_action(true), ExitAction::AskFirst);
        assert_eq!(exit_action(false), ExitAction::ExitNow);
    }

    #[test]
    fn las_etiquetas_siguen_al_idioma() {
        let es = labels(Locale::Es);
        assert_eq!((es.open.as_str(), es.exit.as_str()), ("Abrir", "Salir"));
        let en = labels(Locale::En);
        assert_eq!((en.open.as_str(), en.exit.as_str()), ("Open", "Quit"));
        assert_eq!(es.tooltip, "Vali-PDF-Batcher");
        assert_eq!(en.tooltip, "Vali-PDF-Batcher");
    }

    #[test]
    fn ninguna_etiqueta_queda_como_clave() {
        for l in [Locale::Es, Locale::En] {
            let x = labels(l);
            for t in [x.open, x.exit, x.tooltip] {
                assert!(!t.is_empty() && !t.starts_with("engine."), "{t}");
            }
        }
    }
}
