import i18next from "i18next";
import { markedPages, measurable, omittedPages, withOmissions } from "../hooks/blankDerive";
import { buildMergeRequest } from "../lots";
import { effectiveLookahead } from "../settings";
import type { BlankPage, BlankResult, DocInfo, Finished, MergeRequest, OrderedPlan, OrderKey, PlanConfig, Settings, SpaceCheck } from "../types";
import type { PendingDoc, ProcessedKey, WatchBatchEvent } from "./types";

/** Lo que el pipeline sin interfaz necesita del motor (spec G §2.3). Se inyecta: en la app es `api`, en las pruebas un doble. */
export interface RunnerDeps {
  analyze: (paths: string[]) => Promise<DocInfo[]>;
  detectBlank: (paths: string[], sensitivity: Settings["blankSensitivity"]) => Promise<BlankResult[]>;
  plan: (docs: DocInfo[], config: PlanConfig, order: OrderKey, descending: boolean) => Promise<OrderedPlan>;
  destExists: (dest: string) => Promise<boolean>;
  estimateSpace: (req: MergeRequest) => Promise<SpaceCheck>;
  startMerge: (req: MergeRequest) => Promise<void>;
  /** Escucha el final de la corrida `runId` (solo la suya); se pide ANTES de lanzarla y `ready` dice cuándo ya escucha. */
  finished: (runId: string) => { ready: Promise<void>; done: Promise<Finished>; stop: () => void };
  sleep: (ms: number) => Promise<void>;
  /** Avisa de que la corrida espera a una unión manual («En cola») o de que ya arrancó. */
  onQueued: (queued: boolean) => void;
  /** ¿Se pidió detener la vigilancia? Corta la espera en cola. */
  stopped: () => boolean;
}

/** Reintento en cola mientras hay una unión manual (spec §3.4). */
export const QUEUE_RETRY_MS = 5000;

/** Desenlace de un conjunto entregado. `processed`/`failed` van al acuse de Rust; `pending` a la ficha de pendientes. */
export type RunOutcome =
  | { kind: "merged"; finished: Finished; request: MergeRequest; processed: ProcessedKey[]; failed: string[]; pending: PendingDoc[]; changed: string[]; pdfs: number }
  | { kind: "empty"; pending: PendingDoc[]; changed: string[] }
  | { kind: "aborted"; reason: string; pending: PendingDoc[]; changed: string[] };

const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
const keyOfDoc = (d: DocInfo): ProcessedKey => ({ path: d.path, size: d.size, mtime: d.modified });

/** Documentos que cambiaron entre la instantánea de Rust y el análisis: se dejan fuera y vuelven a esperar (spec §2.3.1). */
export function splitChanged(docs: DocInfo[], snapshot: ProcessedKey[]): { kept: DocInfo[]; changed: string[] } {
  const snap = new Map(snapshot.map((k) => [norm(k.path), k]));
  const kept: DocInfo[] = [];
  const changed: string[] = [];
  for (const d of docs) {
    const s = snap.get(norm(d.path));
    if (s && s.size === d.size && s.mtime === d.modified) kept.push(d);
    else changed.push(d.path);
  }
  return { kept, changed };
}

/** Configuración del plan con las reglas del perfil (la misma que arma la unión manual). */
export function planConfigOf(s: Settings): PlanConfig {
  return { maxPages: s.maxPages, maxBytes: s.maxBytes, slackPercent: s.slackPercent, exceedsIgnoresSlack: s.exceedsIgnoresSlack, splitOversized: s.splitOversized, fillLookahead: effectiveLookahead(s) };
}

/** Páginas en blanco según el perfil: sin una persona solo se omiten con «omitir sin revisar»; el resto solo se anota en el reporte. */
async function applyBlank(docs: DocInfo[], s: Settings, deps: RunnerDeps): Promise<{ docs: DocInfo[]; marked: Record<string, number[]> }> {
  if (s.blankAction === "none") return { docs, marked: {} };
  const paths = docs.filter(measurable).map((d) => d.path);
  const results = paths.length > 0 ? await deps.detectBlank(paths, s.blankSensitivity) : [];
  const detected: Record<string, BlankPage[]> = Object.fromEntries(results.filter((r) => !r.error && r.pages.length > 0).map((r) => [r.path, r.pages]));
  const omitted = omittedPages({ action: s.blankAction, noReview: s.blankAutoOmit, detected, confirmed: {} });
  return { docs: withOmissions(docs, omitted), marked: markedPages(detected, omitted) };
}

function pendingOf(o: OrderedPlan): PendingDoc[] {
  return o.plan.pending.map((i) => o.docs[i]).map((d) => ({ ...keyOfDoc(d), name: d.name, status: d.status }));
}

/** Lanza la unión; con otra en curso espera en cola y reintenta cada 5 s. `null` = arrancó; si no, el motivo para abortar. */
async function startQueued(req: MergeRequest, deps: RunnerDeps, describe: (e: unknown) => string): Promise<string | null> {
  for (;;) {
    try {
      await deps.startMerge(req);
      deps.onQueued(false);
      return null;
    } catch (e) {
      if (!isMergeRunning(e)) return describe(e);
      deps.onQueued(true);
      if (deps.stopped()) return describe(e);
      await deps.sleep(QUEUE_RETRY_MS);
    }
  }
}

/** ¿El motor respondió «ya hay una unión en curso»? (Error con código `engine.cmd.mergeRunning`.) */
export function isMergeRunning(e: unknown): boolean {
  const text = typeof e === "string" ? e : e instanceof Error ? e.message : "";
  return text.includes('"engine.cmd.mergeRunning"');
}

/** Qué documentos quedan unidos y cuáles fallaron: un documento con alguna pieza en un lote fallido cuenta como fallido. */
export function settle(f: Finished, kept: DocInfo[]): { processed: ProcessedKey[]; failed: string[] } {
  const inLots = (status: (s: string) => boolean) => new Set(f.results.filter((r) => status(r.status)).flatMap((r) => (r.docs ?? []).map((d) => norm(d.path))));
  const failed = inLots((s) => s === "failed");
  const done = inLots((s) => s === "sealed" || s === "skipped");
  const processed = kept.filter((d) => done.has(norm(d.path)) && !failed.has(norm(d.path))).map(keyOfDoc);
  return { processed, failed: kept.filter((d) => failed.has(norm(d.path))).map((d) => d.path) };
}

/** Prepara la petición: análisis, cambios, páginas en blanco y plan. `null` si no hay ningún lote que unir. */
async function prepare(batch: WatchBatchEvent, s: Settings, deps: RunnerDeps) {
  const analyzed = await deps.analyze(batch.files.map((f) => f.path));
  const { kept, changed } = splitChanged(analyzed, batch.files);
  const blank = await applyBlank(kept, s, deps);
  const ordered = await deps.plan(blank.docs, planConfigOf(s), s.order, s.descending);
  const pending = pendingOf(ordered);
  if (ordered.plan.lots.length === 0) return { kept, changed, pending, request: null };
  const request: MergeRequest = { ...buildMergeRequest(ordered.docs, ordered.plan, s, {}, blank.marked), runId: batch.runId };
  return { kept, changed, pending, request };
}

/**
 * Une un conjunto entregado por la vigilancia con las reglas ya mezcladas del perfil (`settings` lleva destino e idioma). Sin
 * contraseñas: los cifrados quedan pendientes. Antes de unir comprueba el destino y el espacio; si fallan, aborta (y la vigilancia se
 * pausa). Nunca lanza: un error inesperado es un `aborted` con su motivo.
 */
export async function runWatchBatch(batch: WatchBatchEvent, settings: Settings, deps: RunnerDeps, describe: (e: unknown) => string): Promise<RunOutcome> {
  try {
    return await runPrepared(batch, settings, deps, describe);
  } catch (e) {
    return { kind: "aborted", reason: describe(e), pending: [], changed: [] };
  }
}

async function runPrepared(batch: WatchBatchEvent, settings: Settings, deps: RunnerDeps, describe: (e: unknown) => string): Promise<RunOutcome> {
  const prep = await prepare(batch, settings, deps);
  const base = { pending: prep.pending, changed: prep.changed };
  if (!prep.request) return { kind: "empty", ...base };
  const blocked = await preflight(prep.request, deps, describe);
  if (blocked) return { kind: "aborted", reason: blocked, ...base };
  const listener = deps.finished(batch.runId);
  await listener.ready;
  const failure = await startQueued(prep.request, deps, describe);
  if (failure) {
    listener.stop();
    return { kind: "aborted", reason: failure, ...base };
  }
  const finished = await listener.done;
  listener.stop();
  const pdfs = new Set(prep.request.lots.flatMap((l) => l.inputs.map((i) => norm(i.path)))).size;
  return { kind: "merged", finished, request: prep.request, ...settle(finished, prep.kept), pdfs, ...base };
}

/** El destino debe existir y la unión caber en el disco (spec §2.3.5). Devuelve el motivo si no se puede unir. */
async function preflight(req: MergeRequest, deps: RunnerDeps, describe: (e: unknown) => string): Promise<string | null> {
  if (!(await deps.destExists(req.dest))) return i18next.t("watch.pause.dest");
  const check = await deps.estimateSpace(req).catch((e: unknown) => describe(e));
  if (typeof check === "string") return check;
  return check.ok ? null : i18next.t("watch.pause.space");
}
