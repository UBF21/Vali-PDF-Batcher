pub mod analyze;
pub mod engine;
pub mod merge;
pub mod models;
pub mod naming;
pub mod order;
pub mod plan;
pub mod scan;

use engine::{pdfium::PdfiumReader, qpdf::QpdfMerger, PdfMerger, PdfReader};
use merge::{LotResult, MergeRequest};
use models::{DocInfo, Plan, PlanConfig};
use order::OrderKey;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone)]
struct EngineSet {
    reader: Arc<dyn PdfReader>,
    merger: Arc<dyn PdfMerger>,
}

/// Motores disponibles, o el mensaje (en español) de por qué no lo están.
struct Engines(Result<EngineSet, String>);

impl Engines {
    fn get(&self) -> Result<EngineSet, String> {
        self.0.clone()
    }
}

#[derive(Default)]
struct Runner {
    cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

const STORES: [&str; 3] = ["history", "profiles", "settings"];

fn store_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !STORES.contains(&name) {
        return Err(format!("Almacén desconocido: {name}"));
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{name}.json")))
}

#[tauri::command]
fn load_store(app: AppHandle, name: String) -> Result<Value, String> {
    let path = store_path(&app, &name)?;
    if !path.exists() {
        return Ok(Value::Null);
    }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("{name}.json está dañado: {e}"))
}

#[tauri::command]
fn save_store(app: AppHandle, name: String, data: Value) -> Result<(), String> {
    let path = store_path(&app, &name)?;
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn expand_paths(paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || scan::expand_paths(&paths))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn analyze_pdfs(
    engines: State<'_, Engines>,
    paths: Vec<String>,
    passwords: HashMap<String, String>,
) -> Result<Vec<DocInfo>, String> {
    let reader = engines.get()?.reader;
    tauri::async_runtime::spawn_blocking(move || {
        paths.iter().map(|p| analyze::inspect_one(reader.as_ref(), p, passwords.get(p).map(String::as_str))).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OrderedPlan {
    docs: Vec<DocInfo>,
    plan: Plan,
}

#[tauri::command]
fn plan_lots(mut docs: Vec<DocInfo>, config: PlanConfig, order: OrderKey, descending: bool) -> Result<OrderedPlan, String> {
    order::sort_docs(&mut docs, order, descending);
    let plan = plan::plan_lots(&docs, &config)?;
    Ok(OrderedPlan { docs, plan })
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Finished {
    results: Vec<LotResult>,
    cancelled: bool,
}

#[tauri::command]
fn start_merge(app: AppHandle, state: State<Runner>, engines: State<Engines>, request: MergeRequest) -> Result<(), String> {
    let merger = engines.get()?.merger;
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("Ya hay una unión en curso".into());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let (cancel, running) = (state.cancel.clone(), state.running.clone());
    std::thread::spawn(move || {
        let results = merge::run_merge(&request, merger.as_ref(), &cancel, &mut |p| {
            if let Err(e) = app.emit("merge-progress", p) {
                eprintln!("no se pudo emitir progreso: {e}");
            }
        });
        running.store(false, Ordering::SeqCst);
        let finished = Finished { results, cancelled: cancel.load(Ordering::SeqCst) };
        if let Err(e) = app.emit("merge-finished", finished) {
            eprintln!("no se pudo emitir el resultado final: {e}");
        }
    });
    Ok(())
}

#[tauri::command]
fn cancel_merge(state: State<Runner>) {
    state.cancel.store(true, Ordering::Relaxed);
}

/// Guarda texto (CSV) con BOM para que Excel respete los acentos.
#[tauri::command]
fn export_text(path: String, content: String) -> Result<(), String> {
    fs::write(path, format!("\u{FEFF}{content}")).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("La carpeta ya no existe".into());
    }
    std::process::Command::new("explorer").arg(&path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn build_engines(app: &AppHandle) -> Result<EngineSet, String> {
    let res = app
        .path()
        .resource_dir()
        .map_err(|e| format!("No se encontró la carpeta de recursos: {e}"))?
        .join("resources");
    let reader = PdfiumReader::new(&res)
        .map_err(|e| format!("Falta pdfium.dll: consulta docs/spike-motor-pdf.md ({e})"))?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let qpdf = exe.parent().ok_or("sin carpeta del ejecutable")?.join("qpdf.exe");
    Ok(EngineSet { reader: Arc::new(reader), merger: Arc::new(QpdfMerger::new(qpdf)) })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Runner::default())
        .setup(|app| {
            // Si faltan los motores la app arranca igual; los comandos devuelven el error.
            let engines = build_engines(app.handle());
            if let Err(e) = &engines {
                eprintln!("motores PDF no disponibles: {e}");
            }
            app.manage(Engines(engines));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_store, save_store, expand_paths, analyze_pdfs, plan_lots, start_merge, cancel_merge, export_text,
            open_path,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| eprintln!("error al iniciar la aplicación: {e}"));
}
