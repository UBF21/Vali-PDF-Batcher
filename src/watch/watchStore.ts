import i18next from "i18next";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api } from "../api";
import { describeError } from "../errors";
import { guardedSave, reportLoadFailure } from "../storeBackup";
import { DOC_STATUSES } from "../history";
import { asBool, asNumber, asString, isRecord, versionOf, type StoreIssue } from "../versioned";
import { DEFAULT_PROFILE_ID } from "../profiles";
import { WATCH_RESULTS, type PendingDoc, type ProcessedKey, type WatchConfig, type WatchData, type WatchLogEntry } from "./types";

/** Almacén `watch.json` (spec G §3.2): configuración, huellas procesadas, pendientes y registro. Sin contraseñas ni contenido. */
export const WATCH_SCHEMA = 1;
/** Tope de huellas recordadas (LRU: se olvidan las más antiguas). */
export const MAX_PROCESSED = 5000;
/** Filas del registro de ejecuciones automáticas. */
export const MAX_LOG = 20;
/** Pendientes que se muestran como mucho. */
export const MAX_PENDING = 500;
/** Una ruta más larga que esto no es una ruta de Windows. */
const MAX_PATH = 32_767;

export const DEFAULT_WATCH_CONFIG: WatchConfig = {
  folder: "",
  recursive: true,
  profileId: DEFAULT_PROFILE_ID,
  dest: "",
  quietSecs: 30,
  minDocs: 5,
  maxWaitMins: 30,
  notify: true,
  autostart: false,
};
export const EMPTY_WATCH: WatchData = { config: DEFAULT_WATCH_CONFIG, processed: [], pending: [], log: [] };

/** Entero dentro de [min, max]; fuera de rango o no numérico, el valor por defecto. */
const bounded = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = asNumber(v, Number.NaN);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const pathOf = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= MAX_PATH ? v : null);

/** Configuración válida a partir de lo guardado: cada campo inválido vuelve a su valor por defecto. */
export function sanitizeConfig(raw: unknown, recursiveDefault = DEFAULT_WATCH_CONFIG.recursive): WatchConfig {
  const r = isRecord(raw) ? raw : {};
  const d = DEFAULT_WATCH_CONFIG;
  return {
    folder: pathOf(r.folder) ?? "",
    recursive: asBool(r.recursive, recursiveDefault),
    profileId: asString(r.profileId, d.profileId) || d.profileId,
    dest: pathOf(r.dest) ?? "",
    quietSecs: bounded(r.quietSecs, 5, 600, d.quietSecs),
    minDocs: bounded(r.minDocs, 1, 1000, d.minDocs),
    maxWaitMins: bounded(r.maxWaitMins, 0, 1440, d.maxWaitMins),
    notify: asBool(r.notify, d.notify),
    autostart: asBool(r.autostart, d.autostart),
  };
}

function keyOf(raw: unknown): ProcessedKey | null {
  if (!isRecord(raw)) return null;
  const path = pathOf(raw.path);
  const size = asNumber(raw.size, -1);
  const mtime = asNumber(raw.mtime, Number.NaN);
  return path && size >= 0 && Number.isFinite(mtime) ? { path, size, mtime } : null;
}

function pendingOf(raw: unknown): PendingDoc | null {
  const key = keyOf(raw);
  if (!key || !isRecord(raw) || typeof raw.name !== "string" || !DOC_STATUSES.includes(raw.status as PendingDoc["status"])) return null;
  return { ...key, name: raw.name, status: raw.status as PendingDoc["status"] };
}

function logOf(raw: unknown): WatchLogEntry | null {
  if (!isRecord(raw) || !WATCH_RESULTS.includes(raw.result as WatchLogEntry["result"]) || typeof raw.runId !== "string") return null;
  const at = asNumber(raw.at, Number.NaN);
  if (!Number.isFinite(at)) return null;
  const historyId = typeof raw.historyId === "string" && raw.historyId ? { historyId: raw.historyId } : {};
  const count = (v: unknown) => Math.max(0, Math.floor(asNumber(v, 0)));
  return { at, pdfs: count(raw.pdfs), lots: count(raw.lots), result: raw.result as WatchLogEntry["result"], runId: raw.runId, dest: asString(raw.dest, ""), ...historyId };
}

/** Los elementos válidos de una lista guardada, y si hubo que descartar alguno. */
function listOf<T>(raw: unknown, parse: (v: unknown) => T | null, max: number): { items: T[]; dropped: boolean } {
  const given = Array.isArray(raw) ? raw : [];
  const items = given.flatMap((v) => parse(v) ?? []);
  return { items: items.slice(Math.max(0, items.length - max)), dropped: items.length !== given.length || (raw !== undefined && !Array.isArray(raw)) };
}

/** Lee `watch.json` con tolerancia: lo ajeno se ignora, lo roto se descarta y una versión futura se lee pero no se sobrescribe. */
export function parseWatch(raw: unknown, recursiveDefault = true): { data: WatchData; issue: StoreIssue } {
  if (raw === null || raw === undefined) return { data: { ...EMPTY_WATCH, config: sanitizeConfig({}, recursiveDefault) }, issue: null };
  if (!isRecord(raw)) return { data: EMPTY_WATCH, issue: "corrupt" };
  const processed = listOf(raw.processed, keyOf, MAX_PROCESSED);
  const pending = listOf(raw.pending, pendingOf, MAX_PENDING);
  const log = listOf(raw.log, logOf, MAX_LOG);
  const data = { config: sanitizeConfig(raw.config, recursiveDefault), processed: processed.items, pending: pending.items, log: log.items };
  const future = versionOf(raw, WATCH_SCHEMA) === "future";
  const repaired = processed.dropped || pending.dropped || log.dropped;
  return { data, issue: future ? "future" : repaired ? "repaired" : null };
}

/** Lo que se escribe en disco: versionado y campo a campo. */
export function serializeWatch(d: WatchData): Record<string, unknown> {
  return { schemaVersion: WATCH_SCHEMA, config: sanitizeConfig(d.config), processed: d.processed, pending: d.pending, log: d.log };
}

const fingerprint = (k: ProcessedKey) => `${k.path.replace(/\//g, "\\").toLowerCase()}|${k.size}|${k.mtime}`;

/** Añade huellas al final (las más recientes); una repetida se mueve al final; pasado el tope se olvidan las más antiguas. */
export function withProcessed(list: ProcessedKey[], add: ProcessedKey[]): ProcessedKey[] {
  const fresh = new Set(add.map(fingerprint));
  const kept = list.filter((k) => !fresh.has(fingerprint(k)));
  const merged = [...kept, ...add.map(({ path, size, mtime }) => ({ path, size, mtime }))];
  return merged.slice(Math.max(0, merged.length - MAX_PROCESSED));
}

/** Pendientes nuevos: sustituyen a los de la misma ruta; los más recientes al final. */
export function withPending(list: PendingDoc[], add: PendingDoc[]): PendingDoc[] {
  const paths = new Set(add.map((p) => p.path.toLowerCase()));
  const merged = [...list.filter((p) => !paths.has(p.path.toLowerCase())), ...add];
  return merged.slice(Math.max(0, merged.length - MAX_PENDING));
}

/** La fila nueva va al final; se guardan las últimas `MAX_LOG`. */
export const withLog = (log: WatchLogEntry[], entry: WatchLogEntry): WatchLogEntry[] => [...log, entry].slice(-MAX_LOG);

/** Lo que Rust debe ignorar al vigilar: lo ya unido y los pendientes (no se reintentan solos). */
export const ignoreList = (d: WatchData): ProcessedKey[] => [...d.processed, ...d.pending.map(({ path, size, mtime }) => ({ path, size, mtime }))];

// --- Estado compartido de la app (una sola copia, como la memoria del orden manual) -------------------------------------------

export interface WatchStoreState {
  ready: boolean;
  data: WatchData;
  issue: StoreIssue;
}
const INITIAL: WatchStoreState = { ready: false, data: EMPTY_WATCH, issue: null };
let state: WatchStoreState = INITIAL;
let loading: Promise<void> | null = null;
let saving: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function set(next: WatchStoreState): void {
  state = next;
  listeners.forEach((l) => l());
}

/** Carga `watch.json` una sola vez; nunca lanza: un archivo ilegible arranca vacío y marcado como dañado. */
export function loadWatch(recursiveDefault = true): Promise<void> {
  loading ??= Promise.resolve()
    .then(() => api.loadStore<unknown>("watch"))
    .then((raw) => set({ ready: true, ...parseWatch(raw, recursiveDefault) }))
    .catch((e) => {
      reportLoadFailure(i18next.t("data.storeWatch"), e);
      set({ ready: true, data: parseWatch(null, recursiveDefault).data, issue: "corrupt" });
    });
  return loading;
}

/** Cambia los datos y los guarda en cola (dos guardados nunca se pisan); si falla solo se avisa. Una versión futura no se sobrescribe. */
export function updateWatch(edit: (d: WatchData) => WatchData): void {
  set({ ...state, data: edit(state.data) });
  if (state.issue === "future") return;
  const data = serializeWatch(state.data);
  const { issue } = state;
  saving = saving
    .then(() => guardedSave("watch", issue, () => api.saveStore("watch", data)))
    .catch((e) => void toast.error(i18next.t("app.saveFailed", { what: i18next.t("data.storeWatch"), error: describeError(e) })));
}

/** Lo último guardado en memoria (para leer sin esperar al siguiente pintado). */
export const peekWatch = (): WatchData => state.data;

/** Solo para pruebas: vuelve al estado de recién arrancada la aplicación. */
export function resetWatchForTests(): void {
  state = INITIAL;
  loading = null;
  saving = Promise.resolve();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Los datos de la vigilancia para la interfaz. */
export const useWatchStore = (): WatchStoreState => useSyncExternalStore(subscribe, () => state);
