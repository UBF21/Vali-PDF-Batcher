import i18next from "i18next";
import { buildEntry, type HistoryEntry } from "../history";
import { bannerState } from "../report";
import type { Finished, Settings } from "../types";
import { newId } from "../versioned";
import type { PendingDoc, ProcessedKey, WatchBatchEvent, WatchLogEntry, WatchResult } from "./types";
import { runWatchBatch, type RunOutcome, type RunnerDeps } from "./watchRunner";
import { updateWatch, withLog, withPending, withProcessed } from "./watchStore";

/** Lo que necesita una ejecución automática además del pipeline. */
export interface FlowCtx {
  settings: Settings;
  profile: { id: string; name: string };
  deps: RunnerDeps;
  describe: (e: unknown) => string;
  ack: (runId: string, processed: ProcessedKey[], failed: string[]) => Promise<string[]>;
  record: (entry: HistoryEntry) => void;
  /** Notificación de Windows (solo si la persona la pidió en la vigilancia). */
  notify: ((body: string) => void) | null;
  now: () => number;
}

export interface FlowResult {
  /** Motivo para pausar la vigilancia (destino, espacio, error); `null` si sigue. */
  pause: string | null;
  /** Rutas que agotaron sus 3 reintentos. */
  gaveUp: string[];
  /** Archivos que cambiaron durante el análisis (se toman en la siguiente pasada). */
  changed: number;
}

const RESULT_OF: Record<ReturnType<typeof bannerState>, WatchResult> = { success: "ok", warnings: "warnings", error: "failed", cancelled: "cancelled", empty: "empty" };
const keyOf = ({ path, size, mtime }: ProcessedKey): ProcessedKey => ({ path, size, mtime });

/** Texto de la notificación: lo unido y, si quedó alguno, cuántos necesitan atención. */
export function notifyBody(out: RunOutcome, f: Finished | null): string {
  const pending = out.pending.length > 0 ? i18next.t("watch.notification.pending", { count: out.pending.length }) : "";
  if (out.kind === "aborted") return i18next.t("watch.notification.paused", { reason: out.reason });
  if (!f) return pending || i18next.t("watch.log.result.empty");
  const state = bannerState(f);
  const sealed = f.results.filter((r) => r.status === "sealed").length;
  const head = state === "error" ? i18next.t("watch.notification.failed") : state === "warnings" ? i18next.t("watch.notification.warnings") : i18next.t("watch.notification.done", { pdfs: out.kind === "merged" ? out.pdfs : 0, lots: sealed });
  return [head, pending].filter(Boolean).join(" ");
}

interface LogInput {
  out: RunOutcome;
  runId: string;
  at: number;
  dest: string;
  historyId?: string;
}

function logEntry({ out, runId, at, dest, historyId }: LogInput): WatchLogEntry {
  const f = out.kind === "merged" ? out.finished : null;
  // Como en el Historial: los pendientes que quedaron fuera hacen que la corrida sea «con avisos».
  const result: WatchResult = out.kind === "aborted" ? "aborted" : f ? RESULT_OF[bannerState(f, out.pending.length)] : "empty";
  const lots = f ? f.results.filter((r) => r.status === "sealed").length : 0;
  return { at, pdfs: out.kind === "merged" ? out.pdfs : 0, lots, result, runId, dest, ...(historyId ? { historyId } : {}) };
}

/** La entrada del historial de una corrida automática (con la etiqueta «Automática»). */
function historyOf(out: Extract<RunOutcome, { kind: "merged" }>, ctx: FlowCtx, started: number): HistoryEntry {
  const leftOut = out.pending.map((p: PendingDoc) => ({ path: p.path, name: p.name, status: p.status }));
  const profile = { id: ctx.profile.id, name: ctx.profile.name, modified: false };
  return buildEntry(out.finished, { id: newId(), startedAt: started, durationMs: Math.max(0, ctx.now() - started), settings: ctx.settings, profile, leftOut, auto: true });
}

/**
 * Una ejecución automática completa: une el conjunto, da el acuse a Rust (lo unido y los pendientes no se vuelven a tomar; lo fallido
 * se reintenta), guarda huellas, pendientes y registro, la anota en el Historial y avisa. Nunca lanza.
 */
export async function processBatch(batch: WatchBatchEvent, ctx: FlowCtx): Promise<FlowResult> {
  const started = ctx.now();
  const out = await runWatchBatch(batch, ctx.settings, ctx.deps, ctx.describe);
  const merged = out.kind === "merged" ? out : null;
  const entry = merged ? historyOf(merged, ctx, started) : null;
  if (entry) ctx.record(entry);
  const processed = merged?.processed ?? [];
  const gaveUp = out.kind === "aborted" ? [] : await ctx.ack(batch.runId, [...processed, ...out.pending.map(keyOf)], merged?.failed ?? []).catch(() => []);
  updateWatch((d) => ({
    ...d,
    processed: withProcessed(d.processed, processed),
    pending: withPending(d.pending, out.pending),
    log: withLog(d.log, logEntry({ out, runId: batch.runId, at: started, dest: ctx.settings.destination, historyId: entry?.id })),
  }));
  ctx.notify?.(notifyBody(out, merged?.finished ?? null));
  return { pause: out.kind === "aborted" ? out.reason : null, gaveUp, changed: out.changed.length };
}
