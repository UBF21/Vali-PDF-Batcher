import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AnalyzeProgress, DocInfo, DocumentDetails, Finished, MergeRequest, OrderedPlan, OrderKey, PlanConfig, Progress, SampleSet } from "./types";

export const api = {
  expandPaths: (paths: string[]) => invoke<string[]>("expand_paths", { paths }),
  analyzePdfs: (paths: string[], passwords: Record<string, string>) =>
    invoke<DocInfo[]>("analyze_pdfs", { paths, passwords }),
  planLots: (docs: DocInfo[], config: PlanConfig, order: OrderKey, descending: boolean) =>
    invoke<OrderedPlan>("plan_lots", { docs, config, order, descending }),
  startMerge: (request: MergeRequest) => invoke<void>("start_merge", { request }),
  checkTemplate: (template: string, overwrite: boolean) => invoke<void>("check_template", { template, overwrite }),
  cancelMerge: () => invoke<void>("cancel_merge"),
  pauseMerge: (paused: boolean) => invoke<void>("pause_merge", { paused }),
  findDuplicates: (paths: string[]) => invoke<string[][]>("find_duplicates", { paths }),
  createSamplePdfs: () => invoke<SampleSet>("create_sample_pdfs"),
  exportText: (path: string, content: string) => invoke<void>("export_text", { path, content }),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  /** Abre el Explorador en la carpeta del archivo, con el archivo seleccionado. */
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  /** PNG de la primera página (bytes crudos). La contraseña solo se envía para PDFs que el usuario ya desbloqueó. */
  thumbnail: (path: string, width: number, password?: string) => invoke<ArrayBuffer>("thumbnail", { path, width, password: password ?? null }),
  /** Metadatos del panel de detalle: páginas, tamaño de página, versión, cifrado, peso y fecha. */
  documentDetails: (path: string, password?: string) => invoke<DocumentDetails>("document_details", { path, password: password ?? null }),
  loadStore: <T>(name: string) => invoke<T | null>("load_store", { name }),
  saveStore: (name: string, data: unknown) => invoke<void>("save_store", { name, data }),
};

export const onProgress = (cb: (p: Progress) => void): Promise<UnlistenFn> =>
  listen<Progress>("merge-progress", (e) => cb(e.payload));
export const onAnalyzeProgress = (cb: (p: AnalyzeProgress) => void): Promise<UnlistenFn> =>
  listen<AnalyzeProgress>("analyze-progress", (e) => cb(e.payload));
export const onFinished = (cb: (f: Finished) => void): Promise<UnlistenFn> =>
  listen<Finished>("merge-finished", (e) => cb(e.payload));

export async function pickPdfs(): Promise<string[]> {
  const r = await open({ multiple: true, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  return Array.isArray(r) ? r : r ? [r] : [];
}
export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true });
  return typeof r === "string" ? r : null;
}
export const pickSavePath = (name: string) => save({ defaultPath: name, filters: [{ name: "CSV", extensions: ["csv"] }] });
