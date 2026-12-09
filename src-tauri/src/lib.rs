pub mod models;
pub mod engine;
pub mod merge;
pub mod naming;
pub mod order;
pub mod plan;
pub mod scan;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| eprintln!("error al iniciar la aplicación: {e}"));
}
