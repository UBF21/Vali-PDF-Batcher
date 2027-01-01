import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AnalyzeProgress, BlankResult, BlankSensitivity, ConflictFile, DirStatus, SpaceCheck, DocInfo, DocumentDetails, Finished, MergeRequest, OrderedPlan, OrderKey, PlanConfig, Progress, SampleSet, TrayStatus } from "./types";
import type { LaunchRequest } from "./launch";
import type { ProcessedKey, WatchBatchEvent, WatchNoticeEvent, WatchStartConfig, WatchStateEvent, WatchStatus } from "./watch/types";

export const api = {
  /** `recursive` = false: de una carpeta solo se toman los PDF que están directamente en ella (spec §5.1). */
  expandPaths: (paths: string[], recursive = true) => invoke<string[]>("expand_paths", { paths, recursive }),
  analyzePdfs: (paths: string[], passwords: Record<string, string>) =>
    invoke<DocInfo[]>("analyze_pdfs", { paths, passwords }),
  planLots: (docs: DocInfo[], config: PlanConfig, order: OrderKey, descending: boolean) =>
    invoke<OrderedPlan>("plan_lots", { docs, config, order, descending }),
  startMerge: (request: MergeRequest) => invoke<void>("start_merge", { request }),
  /** Archivos del destino que se sobrescribirían (vacío con otra política); valida la petición como `startMerge`. */
  listConflicts: (request: MergeRequest) => invoke<ConflictFile[]>("list_conflicts", { request }),
  /** Espacio libre (bytes) en el volumen de una carpeta; null si no se puede medir. */
  freeSpace: (path: string) => invoke<number | null>("free_space", { path }),
  /** ¿Cabe esta unión en el disco? Se consulta antes de empezar; el motor lo vuelve a comprobar lote a lote. */
  estimateSpace: (request: MergeRequest) => invoke<SpaceCheck>("estimate_space", { request }),
  checkTemplate: (template: string, overwrite: boolean) => invoke<void>("check_template", { template, overwrite }),
  cancelMerge: () => invoke<void>("cancel_merge"),
  /** Bandeja del sistema: aplica el ajuste y el idioma; devuelve el estado real (icono creado, ventana visible). */
  setTrayPrefs: (keep: boolean, language: string) => invoke<TrayStatus>("set_tray_prefs", { keep, language }),
  trayStatus: () => invoke<TrayStatus>("tray_status"),
  /** Lo mismo que elegir «Abrir» o «Salir» en el menú del icono de la bandeja. */
  trayActivate: (action: "open" | "exit") => invoke<void>("tray_activate", { action }),
  pauseMerge: (paused: boolean) => invoke<void>("pause_merge", { paused }),
  findDuplicates: (paths: string[]) => invoke<string[][]>("find_duplicates", { paths }),
  createSamplePdfs: () => invoke<SampleSet>("create_sample_pdfs"),
  exportText: (path: string, content: string) => invoke<void>("export_text", { path, content }),
  // Abrir y mostrar lo hacen comandos del motor que validan la ruta (local, existente, del tipo esperado; los PDF, con extensión .pdf real)
  // y llaman al plugin opener desde Rust: la ventana no tiene permisos del plugin.
  /** Abre una carpeta en el Explorador. */
  openPath: (path: string) => invoke<void>("open_folder", { path }),
  /** Abre el Explorador en la carpeta del archivo, con el archivo seleccionado. */
  revealPath: (path: string) => invoke<void>("reveal_in_folder", { path }),
  /** Abre un PDF con la aplicación predeterminada del sistema. */
  openDocument: (path: string) => invoke<void>("open_document", { path }),
  /** PNG de la primera página (bytes crudos). La contraseña solo se envía para PDFs que el usuario ya desbloqueó. */
  thumbnail: (path: string, width: number, password?: string) => invoke<ArrayBuffer>("thumbnail", { path, width, password: password ?? null }),
  /** Una página (desde 1) como PNG (bytes crudos): miniaturas de la hoja de páginas en blanco. Nunca pasa por la caché de disco. */
  renderPage: (path: string, page: number, width: number, password?: string) => invoke<ArrayBuffer>("render_page", { path, page, width, password: password ?? null }),
  /** Busca páginas en blanco (solo lee). Un resultado por documento, con su `error` si no se pudo medir. Las contraseñas solo son de documentos ya desbloqueados. */
  detectBlankPages: (paths: string[], passwords: Record<string, string>, sensitivity: BlankSensitivity) =>
    invoke<BlankResult[]>("detect_blank_pages", { paths, passwords, sensitivity }),
  /** Detiene la detección de páginas en blanco en curso. */
  cancelBlank: () => invoke<void>("cancel_blank"),
  /** Metadatos del panel de detalle: páginas, tamaño de página, versión, cifrado, peso y fecha. */
  documentDetails: (path: string, password?: string) => invoke<DocumentDetails>("document_details", { path, password: password ?? null }),
  /** Tamaño visible (ancho, alto en pt) de cada página, solo lectura: para contar cuántas páginas cambiaría «Tamaño de página». */
  pageSizes: (path: string, password?: string) => invoke<[number, number][]>("page_sizes", { path, password: password ?? null }),
  /** ¿Existe esta carpeta, es local y se puede escribir en ella? Solo mira; no crea nada (P2). */
  dirStatus: (path: string) => invoke<DirStatus>("dir_status", { path }),
  /** Lo recibido por la línea de órdenes o desde otra ejecución, ya validado por el motor (spec E). Un solo consumo: lo vacía. */
  takeLaunchRequest: () => invoke<LaunchRequest>("take_launch_request"),
  /** Carpeta vigilada (spec G): valida y arranca el sondeo; `processed` son las huellas que no se vuelven a tomar. */
  watchStart: (config: WatchStartConfig, processed: ProcessedKey[], locale: string) => invoke<WatchStateEvent>("watch_start", { config, processed, locale }),
  watchStop: () => invoke<void>("watch_stop"),
  /** Acuse de un conjunto entregado; devuelve las rutas que agotaron sus 3 reintentos. */
  watchAck: (runId: string, processed: ProcessedKey[], failed: string[]) => invoke<string[]>("watch_ack", { runId, processed, failed }),
  watchStatus: () => invoke<WatchStatus>("watch_status"),
  loadStore: <T>(name: string) => invoke<T | null>("load_store", { name }),
  saveStore: (name: string, data: unknown) => invoke<void>("save_store", { name, data }),
  /** Copia `<nombre>.json` a `<nombre>.json.bak-<sello>` (si existe) antes de sobrescribir un almacén dañado o reparado. */
  backupStore: (name: string) => invoke<void>("backup_store", { name }),
};

export const onProgress = (cb: (p: Progress) => void): Promise<UnlistenFn> =>
  listen<Progress>("merge-progress", (e) => cb(e.payload));
export const onAnalyzeProgress = (cb: (p: AnalyzeProgress) => void): Promise<UnlistenFn> =>
  listen<AnalyzeProgress>("analyze-progress", (e) => cb(e.payload));
export const onBlankProgress = (cb: (p: AnalyzeProgress) => void): Promise<UnlistenFn> =>
  listen<AnalyzeProgress>("blank-progress", (e) => cb(e.payload));
export const onFinished = (cb: (f: Finished) => void): Promise<UnlistenFn> =>
  listen<Finished>("merge-finished", (e) => cb(e.payload));

/**
 * Avisa de que se pidió cerrar la ventana. Si `shouldBlock` devuelve true el cierre se detiene (para preguntar).
 * Fuera de una ventana Tauri no hace nada. Devuelve la función que quita la escucha.
 */
export async function onCloseRequested(shouldBlock: () => boolean): Promise<UnlistenFn> {
  try {
    return await getCurrentWindow().onCloseRequested((e) => {
      if (shouldBlock()) e.preventDefault();
    });
  } catch {
    return () => undefined;
  }
}
/** «Salir» desde la bandeja con una unión en curso: Rust muestra la ventana y la interfaz pregunta antes de cerrar. */
export const onTrayExitRequested = (cb: () => void): Promise<UnlistenFn> => listen("tray-exit-requested", () => cb());
/** Otra ejecución entregó archivos (spec E §3.2): el evento no lleva datos; se recogen con `api.takeLaunchRequest`. */
export const onLaunchRequest = (cb: () => void): Promise<UnlistenFn> => listen("launch-request", () => cb());
/** Estado en vivo de la carpeta vigilada (como mucho 2 por segundo). */
export const onWatchState = (cb: (s: WatchStateEvent) => void): Promise<UnlistenFn> => listen<WatchStateEvent>("watch-state", (e) => cb(e.payload));
/** Un conjunto de PDFs de la carpeta vigilada está listo para unirse. */
export const onWatchBatch = (cb: (b: WatchBatchEvent) => void): Promise<UnlistenFn> => listen<WatchBatchEvent>("watch-batch", (e) => cb(e.payload));
/** Avisos únicos de la vigilancia (PDFs solo en la nube, demasiados archivos). */
export const onWatchNotice = (cb: (n: WatchNoticeEvent) => void): Promise<UnlistenFn> => listen<WatchNoticeEvent>("watch-notice", (e) => cb(e.payload));
/** Cierra la ventana sin volver a pedir confirmación. */
export const destroyWindow = (): Promise<void> => getCurrentWindow().destroy();

export async function pickPdfs(): Promise<string[]> {
  const r = await open({ multiple: true, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  return Array.isArray(r) ? r : r ? [r] : [];
}
export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true });
  return typeof r === "string" ? r : null;
}
export const pickSavePath = (name: string) => save({ defaultPath: name, filters: [{ name: "CSV", extensions: ["csv"] }] });
