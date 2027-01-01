import i18next from "i18next";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import { guardedSave, reportLoadFailure } from "./storeBackup";
import { rankKey } from "./manualOrder";
import { isRecord, versionOf, type StoreIssue } from "./versioned";

/** Almacén `memory.json` (spec I §3.1): el orden manual que se recuerda entre sesiones. Solo rutas locales y su posición, nunca contenido ni claves. */
export const MEMORY_SCHEMA = 1;
/** Tope de rutas recordadas: al pasarlo se olvidan las menos recientes (LRU). */
export const MAX_REMEMBERED = 5000;
/** Una ruta más larga que esto no es una ruta de Windows: se ignora al leer. */
const MAX_KEY = 1024;

export type Ranks = Record<string, number>;
export interface MemoryData {
  manualOrder: Ranks;
}
export const EMPTY_MEMORY: MemoryData = { manualOrder: {} };

/** Se queda con las últimas `MAX_REMEMBERED` entradas (las más recientes van al final del objeto). */
function capped(entries: [string, number][]): Ranks {
  return Object.fromEntries(entries.slice(Math.max(0, entries.length - MAX_REMEMBERED)));
}

/** Entradas válidas de un `manualOrder` ajeno y si hubo que descartar alguna (clave que no es texto razonable o rank que no es un número ≥ 0). */
function validEntries(raw: Record<string, unknown>): { entries: [string, number][]; dropped: boolean } {
  const entries = Object.entries(raw).filter((e): e is [string, number] => e[0].length > 0 && e[0].length <= MAX_KEY && typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= 0);
  return { entries, dropped: entries.length !== Object.keys(raw).length };
}

/** Lee el almacén con tolerancia: lo ajeno se ignora, lo roto se descarta y una versión futura se lee pero no se sobrescribe. */
export function parseMemory(raw: unknown): { data: MemoryData; issue: StoreIssue } {
  if (raw === null || raw === undefined) return { data: EMPTY_MEMORY, issue: null };
  if (!isRecord(raw)) return { data: EMPTY_MEMORY, issue: "corrupt" };
  const source = isRecord(raw.manualOrder) ? raw.manualOrder : {};
  const { entries, dropped } = validEntries(source);
  const future = versionOf(raw, MEMORY_SCHEMA) === "future";
  const bad = raw.manualOrder !== undefined && !isRecord(raw.manualOrder);
  return { data: { manualOrder: capped(entries) }, issue: future ? "future" : dropped || bad ? "repaired" : null };
}

export const serializeMemory = (d: MemoryData): unknown => ({ schemaVersion: MEMORY_SCHEMA, manualOrder: d.manualOrder });

/** Los ranks tras fijar `order` (la lista completa en el orden manual): sus rutas pasan a ser las más recientes. Las de otras sesiones se conservan. */
export function withOrder(ranks: Ranks, order: string[]): Ranks {
  const mine = new Set(order.map(rankKey));
  const kept = Object.entries(ranks).filter(([k]) => !mine.has(k));
  return capped([...kept, ...order.map((p, i): [string, number] => [rankKey(p), i])]);
}

export type MemoryStatus = "loading" | "ready";
export interface MemoryState {
  status: MemoryStatus;
  ranks: Ranks;
  issue: StoreIssue;
}
const INITIAL: MemoryState = { status: "loading", ranks: {}, issue: null };

let state: MemoryState = INITIAL;
let loading: Promise<void> | null = null;
let saving: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function set(next: MemoryState): void {
  state = next;
  listeners.forEach((l) => l());
}

/** Carga el almacén una sola vez; nunca lanza: un archivo ilegible arranca vacío y marcado como dañado. */
export function loadMemory(): Promise<void> {
  loading ??= Promise.resolve()
    .then(() => api.loadStore<unknown>("memory"))
    .then((raw) => {
      const { data, issue } = parseMemory(raw);
      set({ status: "ready", ranks: data.manualOrder, issue });
    })
    .catch((e) => {
      reportLoadFailure(i18next.t("data.storeMemory"), e);
      set({ status: "ready", ranks: {}, issue: "corrupt" });
    });
  return loading;
}

/** Guarda lo último (en cola: dos guardados nunca se pisan); si falla solo se avisa. Una versión futura no se sobrescribe. */
/** `issue`: cómo se cargó el almacén que se va a reescribir (por defecto, el estado actual); decide si antes se copia el archivo. */
function persist(issue: StoreIssue = state.issue): void {
  if (issue === "future") return;
  const data = serializeMemory({ manualOrder: state.ranks });
  saving = saving
    .then(() => guardedSave("memory", issue, () => api.saveStore("memory", data)))
    .catch((e) => void toast.error(i18next.t("app.saveFailed", { what: i18next.t("data.storeMemory"), error: describeError(e) })));
}

/** Los ranks recordados, esperando a que termine la carga si hace falta. */
export async function recalledRanks(): Promise<Ranks> {
  await loadMemory();
  return state.ranks;
}

/** Recuerda `order` como el orden manual de esas rutas. Solo se llama cuando la persona cambia algo con el criterio manual. */
export async function rememberOrder(order: string[]): Promise<void> {
  if (order.length === 0) return;
  await loadMemory();
  set({ ...state, ranks: withOrder(state.ranks, order) });
  persist();
}

/** «Olvidar el orden manual»: vacía la memoria y deja el almacén vacío (también repara uno dañado). */
export function forgetOrder(): void {
  const was = state.issue;
  if (was === "future") return;
  set({ status: "ready", ranks: {}, issue: null });
  // Olvidar repara un almacén dañado, pero el archivo original se copia antes de vaciarlo.
  persist(was);
}

/** Solo para pruebas: vuelve al estado de recién arrancada la aplicación. */
export function resetMemoryForTests(): void {
  state = INITIAL;
  loading = null;
  saving = Promise.resolve();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  void loadMemory();
  return () => void listeners.delete(l);
};

/** Estado de la memoria para la interfaz (carga, dañada, cuántas rutas recuerda). */
export function useMemoryOrder(): MemoryState & { count: number } {
  const s = useSyncExternalStore(subscribe, () => state);
  return { ...s, count: Object.keys(s.ranks).length };
}
