import type { DocStatus, EngineMsg } from "../types";

/** Configuración de la carpeta vigilada (spec G §2.1) tal como se guarda en `watch.json`. */
export interface WatchConfig {
  folder: string;
  recursive: boolean;
  profileId: string;
  dest: string;
  quietSecs: number;
  minDocs: number;
  /** 0 = sin temporizador. */
  maxWaitMins: number;
  notify: boolean;
  autostart: boolean;
}

/** Huella de un archivo (ruta, tamaño en bytes y fecha de modificación en segundos Unix, como `DocInfo.modified`). */
export interface ProcessedKey {
  path: string;
  size: number;
  mtime: number;
}

/** Un PDF que la vigilancia no pudo unir sin una persona (cifrado sin clave, dañado…): sigue en la carpeta. */
export interface PendingDoc extends ProcessedKey {
  name: string;
  status: DocStatus;
}

/** Desenlace de una ejecución automática para el registro. */
export type WatchResult = "ok" | "warnings" | "failed" | "cancelled" | "empty" | "aborted";
export const WATCH_RESULTS: readonly WatchResult[] = ["ok", "warnings", "failed", "cancelled", "empty", "aborted"];

/** Una fila del registro de ejecuciones automáticas (últimas 20). */
export interface WatchLogEntry {
  at: number;
  pdfs: number;
  lots: number;
  result: WatchResult;
  runId: string;
  dest: string;
  /** Entrada del historial de esta corrida (si llegó a unir). */
  historyId?: string;
}

export interface WatchData {
  config: WatchConfig;
  /** Huellas ya unidas o ya resueltas: no se vuelven a tomar (tope 5 000, las más recientes al final). */
  processed: ProcessedKey[];
  pending: PendingDoc[];
  log: WatchLogEntry[];
}

/** Fases que emite el hilo de Rust (`watch-state`). */
export type WatchPhase = "idle" | "settling" | "waiting" | "ready" | "paused";

export interface WatchStateEvent {
  phase: WatchPhase;
  folder: string;
  docs: number;
  stable: number;
  minDocs: number;
  secsLeft: number | null;
  reason: EngineMsg | null;
}

export interface WatchBatchEvent {
  runId: string;
  files: ProcessedKey[];
}

export interface WatchNoticeEvent {
  kind: "cloudOnly" | "overflow";
  paths: string[];
}

export interface WatchStatus {
  active: boolean;
  state: WatchStateEvent | null;
}

/** Lo que `watch_start` recibe del lado de Rust (validado allí otra vez). */
export interface WatchStartConfig {
  folder: string;
  recursive: boolean;
  quietSecs: number;
  minDocs: number;
  maxWaitMins: number;
  dest: string;
  originalsDir: string | null;
  encryptOutput: boolean;
}

/** Lo que hace la ejecución automática en curso (para el estado en vivo). */
export type RunStep = { kind: "preparing" } | { kind: "queued" } | { kind: "running"; lot: number; total: number };
