import i18next from "i18next";
import { bannerState } from "./report";
import { errorText, fileLabel, renderMsg, verifiedKey, warningText } from "./recut";
import { rulesOf, sanitizeRules, type ProfileRules } from "./profiles";
import { ORIGINALS_MODES, type DocStatus, type EngineMsg, type Finished, type LeftOut, type LotStatus, type OriginalsMode, type ReportKind, type Settings } from "./types";
import { asBool, asNumber, asString, fold, isRecord, versionOf, type StoreIssue } from "./versioned";

export const HISTORY_SCHEMA = 1;
/** Ejecuciones que se conservan por defecto (spec §5.17); el usuario puede cambiarlo. */
export const DEFAULT_HISTORY_LIMIT = 200;
export const LIMIT_CHOICES = [50, 100, 200, 500, 1000] as const;
const MAX_LIMIT = 5000;

export type Outcome = "ok" | "warnings" | "failed" | "cancelled";
export const OUTCOMES: readonly Outcome[] = ["ok", "warnings", "failed", "cancelled"];
const LOT_STATUSES: readonly LotStatus[] = ["sealed", "skipped", "failed"];
export const DOC_STATUSES: readonly DocStatus[] = ["ok", "needsPassword", "wrongPassword", "corrupt", "unreadable", "zeroPages", "cloudOnly", "inUse", "allBlank"];
const REPORT_KINDS: readonly ReportKind[] = ["report", "pending", "summary"];

/** Un lote re-cortado por peso, tal como queda en el historial (solo bytes y contadores). */
export interface HistoryRecut {
  firstBytes: number;
  limitBytes: number;
  parts: number;
}
export interface HistoryLot {
  n: number;
  /** 1 = el lote del plan; 2.. = continuación de un re-corte por peso (3b, 3c…). Ausente = 1. */
  part?: number;
  /** Presente si este lote es una parte de un lote re-cortado por peso. */
  recut?: HistoryRecut | null;
  /** Archivo de salida (ruta completa); null si el lote no se creó. */
  file: string | null;
  pages: number;
  bytes: number;
  status: LotStatus;
  /** Texto en el idioma de la ejecución (para entradas antiguas y como respaldo). */
  error: string | null;
  warning: string | null;
  /** Mensajes con código del motor: se vuelven a traducir al idioma actual al mostrarlos (spec i18n §5.1). */
  errorMsg?: EngineMsg | null;
  warningMsgs?: EngineMsg[];
  /** Cuántos documentos de origen lleva (no se guardan sus nombres ni rutas). */
  docs: number;
  /** El lote salió cifrado (solo el hecho: la clave no existe en el historial). Ausente = no. */
  encrypted?: boolean;
  /** Qué se verificó de verdad (ausente con el nivel rápido). */
  verified?: "standard" | "full" | "partial" | "failed";
}
export interface HistoryPending {
  name: string;
  status: DocStatus;
}
export interface HistoryEntry {
  id: string;
  /** Inicio de la unión (milisegundos Unix). */
  startedAt: number;
  durationMs: number;
  profile: { id: string | null; name: string | null; modified: boolean };
  /** Reglas con las que se ejecutó (sin contraseñas ni rutas de documentos). */
  rules: ProfileRules;
  destination: string;
  outcome: Outcome;
  totals: { lots: number; sealed: number; failed: number; skipped: number; docs: number; pages: number };
  lots: HistoryLot[];
  pending: HistoryPending[];
  reports: { kind: ReportKind; path: string }[];
  originals: { mode: OriginalsMode; dir: string } | null;
  note: string | null;
  /** Reintentos de lotes fallidos hechos sobre esta corrida (la entrada se actualiza, no se duplica). Ausente = ninguno. */
  retries?: number;
  /** Corrida automática de la carpeta vigilada (spec G). Ausente = manual. */
  auto?: boolean;
}

export interface RunContext {
  id: string;
  startedAt: number;
  durationMs: number;
  settings: Settings;
  profile: { id: string | null; name: string | null; modified: boolean };
  leftOut: LeftOut[];
  /** Reintentos de lotes fallidos ya fundidos en este resultado (P4). */
  retries?: number;
  /** La lanzó la carpeta vigilada, no una persona. */
  auto?: boolean;
}

const OUTCOME_OF = { error: "failed", cancelled: "cancelled", warnings: "warnings", empty: "failed", success: "ok" } as const;

function totalsOf(f: Finished): HistoryEntry["totals"] {
  const sealed = f.results.filter((r) => r.status === "sealed");
  return {
    lots: f.results.length,
    sealed: sealed.length,
    failed: f.results.filter((r) => r.status === "failed").length,
    skipped: f.results.filter((r) => r.status === "skipped").length,
    docs: sealed.reduce((n, r) => n + (r.docs?.length ?? 0), 0),
    pages: sealed.reduce((n, r) => n + r.pages, 0),
  };
}

function noteOf(f: Finished, outcome: Outcome): string | null {
  if (f.error != null) return f.error;
  return outcome === "failed" && f.results.length === 0 && !f.cancelled ? i18next.t("history.noLots") : null;
}

/** Entrada del historial para una unión terminada (también con avisos, fallo o cancelación). Sin contraseñas ni contenido. */
export function buildEntry(f: Finished, ctx: RunContext): HistoryEntry {
  const outcome = OUTCOME_OF[bannerState(f, ctx.leftOut.length)];
  return {
    id: ctx.id,
    startedAt: ctx.startedAt,
    durationMs: ctx.durationMs,
    profile: ctx.profile,
    rules: rulesOf(ctx.settings),
    destination: ctx.settings.destination,
    outcome,
    totals: totalsOf(f),
    lots: f.results.map((r) => ({
      n: r.n,
      part: r.part ?? 1,
      recut: r.recut ? { firstBytes: r.recut.firstBytes, limitBytes: r.recut.limitBytes, parts: r.recut.parts } : null,
      file: r.output ?? r.file,
      pages: r.pages,
      bytes: r.bytes,
      status: r.status,
      error: errorText(r),
      warning: warningText(r),
      ...(r.errorMsg ? { errorMsg: r.errorMsg } : {}),
      ...(r.warningMsgs && r.warningMsgs.length > 0 ? { warningMsgs: r.warningMsgs } : {}),
      docs: r.docs?.length ?? 0,
      ...(r.encrypted ? { encrypted: true } : {}),
      ...(verifiedKey(r.verified) ? { verified: verifiedKey(r.verified) as NonNullable<HistoryLot["verified"]> } : {}),
    })),
    pending: ctx.leftOut.map((l) => ({ name: l.name, status: l.status })),
    reports: f.reports?.files.map((x) => ({ kind: x.kind, path: x.path })) ?? [],
    originals: f.originals ? { mode: f.originals.mode, dir: f.originals.dir } : null,
    note: noteOf(f, outcome),
    ...(ctx.retries ? { retries: ctx.retries } : {}),
    ...(ctx.auto ? { auto: true } : {}),
  };
}

/** La entrada nueva va primero; pasado el límite se recortan las más antiguas. */
export const addEntry = (entries: HistoryEntry[], entry: HistoryEntry, limit: number): HistoryEntry[] => [entry, ...entries].slice(0, limit);

/**
 * Una corrida reintentada deja UNA entrada con el estado final por lote: reemplaza a la suya en su sitio (conserva el orden). Si ya no
 * está (la persona la borró o el límite la recortó), se agrega como nueva.
 */
export const upsertEntry = (entries: HistoryEntry[], entry: HistoryEntry, limit: number): HistoryEntry[] =>
  entries.some((e) => e.id === entry.id) ? entries.map((e) => (e.id === entry.id ? entry : e)) : addEntry(entries, entry, limit);

// --- Lectura tolerante -------------------------------------------------------------------------

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const nullableString = (v: unknown): string | null => (typeof v === "string" ? v : null);
const count = (v: unknown): number => Math.max(0, Math.floor(asNumber(v, 0)));
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);

function sanitizeRecut(raw: unknown): HistoryRecut | null {
  if (!isRecord(raw)) return null;
  return { firstBytes: count(raw.firstBytes), limitBytes: count(raw.limitBytes), parts: Math.max(2, count(raw.parts)) };
}

function sanitizeMsg(raw: unknown): EngineMsg | null {
  if (!isRecord(raw) || typeof raw.code !== "string" || raw.code === "") return null;
  const params = isRecord(raw.params) ? Object.fromEntries(Object.entries(raw.params).filter((e): e is [string, string] => typeof e[1] === "string")) : undefined;
  return params ? { code: raw.code, params } : { code: raw.code };
}

/** Los mensajes con código solo existen en entradas nuevas: si faltan, la entrada queda como siempre. */
function msgFields(raw: Record<string, unknown>): Pick<HistoryLot, "errorMsg" | "warningMsgs"> {
  const errorMsg = sanitizeMsg(raw.errorMsg);
  const warningMsgs = list(raw.warningMsgs).flatMap((m) => sanitizeMsg(m) ?? []);
  return { ...(errorMsg ? { errorMsg } : {}), ...(warningMsgs.length > 0 ? { warningMsgs } : {}) };
}

function sanitizeLot(raw: unknown): HistoryLot | null {
  const status = isRecord(raw) ? oneOf(raw.status, LOT_STATUSES) : null;
  if (!isRecord(raw) || !status) return null;
  return {
    n: count(raw.n),
    part: Math.max(1, count(raw.part)),
    recut: sanitizeRecut(raw.recut),
    file: nullableString(raw.file),
    pages: count(raw.pages),
    bytes: count(raw.bytes),
    status,
    error: nullableString(raw.error),
    warning: nullableString(raw.warning),
    ...msgFields(raw),
    docs: count(raw.docs),
    ...(raw.encrypted === true ? { encrypted: true } : {}),
    ...(raw.verified === "standard" || raw.verified === "full" || raw.verified === "partial" || raw.verified === "failed" ? { verified: raw.verified } : {}),
  };
}

function sanitizePending(raw: unknown): HistoryPending | null {
  const status = isRecord(raw) ? oneOf(raw.status, DOC_STATUSES) : null;
  return isRecord(raw) && status && typeof raw.name === "string" ? { name: raw.name, status } : null;
}

function sanitizeReport(raw: unknown): HistoryEntry["reports"][number] | null {
  const kind = isRecord(raw) ? oneOf(raw.kind, REPORT_KINDS) : null;
  return isRecord(raw) && kind && typeof raw.path === "string" ? { kind, path: raw.path } : null;
}

function sanitizeOriginals(raw: unknown): HistoryEntry["originals"] {
  const mode = isRecord(raw) ? oneOf(raw.mode, ORIGINALS_MODES) : null;
  return isRecord(raw) && mode && mode !== "keep" ? { mode, dir: asString(raw.dir, "") } : null;
}


function sanitizeTotals(raw: unknown): HistoryEntry["totals"] {
  const t = isRecord(raw) ? raw : {};
  return { lots: count(t.lots), sealed: count(t.sealed), failed: count(t.failed), skipped: count(t.skipped), docs: count(t.docs), pages: count(t.pages) };
}

/** Identificador, inicio y resultado: sin ellos la entrada no sirve. */
function entryHead(raw: Record<string, unknown>): { id: string; startedAt: number; outcome: Outcome } | null {
  const outcome = oneOf(raw.outcome, OUTCOMES);
  const { id, startedAt } = raw;
  if (!outcome || typeof id !== "string" || id === "") return null;
  return typeof startedAt === "number" && Number.isFinite(startedAt) ? { id, startedAt, outcome } : null;
}

function sanitizeEntry(raw: unknown): HistoryEntry | null {
  const head = isRecord(raw) ? entryHead(raw) : null;
  if (!isRecord(raw) || !head) return null;
  const p = isRecord(raw.profile) ? raw.profile : {};
  return {
    ...head,
    durationMs: count(raw.durationMs),
    profile: { id: nullableString(p.id), name: nullableString(p.name), modified: asBool(p.modified, false) },
    rules: sanitizeRules(raw.rules),
    destination: asString(raw.destination, ""),
    totals: sanitizeTotals(raw.totals),
    lots: list(raw.lots).flatMap((l) => sanitizeLot(l) ?? []),
    pending: list(raw.pending).flatMap((l) => sanitizePending(l) ?? []),
    reports: list(raw.reports).flatMap((l) => sanitizeReport(l) ?? []),
    originals: sanitizeOriginals(raw.originals),
    note: nullableString(raw.note),
    ...(count(raw.retries) > 0 ? { retries: count(raw.retries) } : {}),
    ...(raw.auto === true ? { auto: true } : {}),
  };
}

export interface HistoryData {
  entries: HistoryEntry[];
  limit: number;
}
export interface ParsedHistory extends HistoryData {
  issue: StoreIssue;
}

const validLimit = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_LIMIT ? v : null);

/** Entradas válidas y sin repetir, en el orden guardado. */
function sanitizeEntries(given: unknown[]): HistoryEntry[] {
  const ids = new Set<string>();
  return given.flatMap((e) => {
    const entry = sanitizeEntry(e);
    if (!entry || ids.has(entry.id)) return [];
    ids.add(entry.id);
    return [entry];
  });
}

/** Lee lo guardado con tolerancia total: nunca lanza; lo roto se descarta y se avisa. */
export function parseHistory(raw: unknown): ParsedHistory {
  const fresh: ParsedHistory = { entries: [], limit: DEFAULT_HISTORY_LIMIT, issue: null };
  if (raw == null || Array.isArray(raw)) return fresh;
  if (!isRecord(raw)) return { ...fresh, issue: "corrupt" };
  const given = list(raw.entries);
  const entries = sanitizeEntries(given);
  const limit = validLimit(raw.limit);
  const repaired = entries.length < given.length || (raw.limit !== undefined && limit === null);
  const issue: StoreIssue = versionOf(raw, HISTORY_SCHEMA) === "future" ? "future" : repaired ? "repaired" : null;
  const max = limit ?? DEFAULT_HISTORY_LIMIT;
  return { entries: entries.slice(0, max), limit: max, issue };
}

/** Lo que se escribe en disco: versionado y filtrado campo a campo (nada ajeno, nunca contraseñas). */
export function serializeHistory(data: HistoryData): Record<string, unknown> {
  const entries = data.entries.flatMap((e) => sanitizeEntry(e) ?? []);
  return { schemaVersion: HISTORY_SCHEMA, limit: data.limit, entries };
}

// --- Filtros -----------------------------------------------------------------------------------

export interface HistoryFilter {
  query: string;
  outcome: Outcome | "all";
}

/** Entradas que cumplen el resultado y contienen el texto en su perfil, destino, archivos de salida o nota. */
export function filterEntries(entries: HistoryEntry[], filter: HistoryFilter): HistoryEntry[] {
  const q = fold(filter.query.trim());
  return entries.filter((e) => {
    if (filter.outcome !== "all" && e.outcome !== filter.outcome) return false;
    if (!q) return true;
    const hay = [e.profile.name ?? "", e.destination, e.note ?? "", ...e.lots.map((l) => l.file ?? ""), ...e.pending.map((p) => p.name)];
    return fold(hay.join("\n")).includes(q);
  });
}

/** Motivo de un lote de una ejecución guardada, en el idioma ACTUAL si hay mensajes con código; si no, el texto guardado. */
export function lotProblem(lot: HistoryLot): string | null {
  const error = lot.errorMsg ? renderMsg(lot.errorMsg) : lot.error;
  if (error) return lot.errorMsg && fileLabel(lot.errorMsg) ? `${error} · ${fileLabel(lot.errorMsg)}` : error;
  const warnings = (lot.warningMsgs ?? []).map(renderMsg).filter(Boolean).join(" · ");
  return warnings || lot.warning || null;
}

/** Nota de una ejecución: la de «sin lotes» se escribe en el idioma actual aunque se guardara en otro. */
export function noteLabel(note: string | null): string | null {
  if (note == null) return null;
  const known = ["es", "en"].map((lng) => i18next.t("history.noLots", { lng }));
  return known.includes(note) ? i18next.t("history.noLots") : note;
}
