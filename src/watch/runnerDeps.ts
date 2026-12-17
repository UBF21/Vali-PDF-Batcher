import type { UnlistenFn } from "@tauri-apps/api/event";
import { api, onFinished, onProgress } from "../api";
import type { Finished } from "../types";
import type { RunStep } from "./types";
import type { RunnerDeps } from "./watchRunner";

/** Corrida automática que el motor está uniendo ahora (para avisar a la unión manual y al cerrar). */
let current: string | null = null;

/** ¿Hay una unión automática de la vigilancia en curso? */
export const autoRunActive = (): boolean => current !== null;
/** Identidad de la unión automática en curso, o `null`. */
export const autoRunId = (): string | null => current;

/** Solo para pruebas. */
export function resetAutoRunForTests(): void {
  current = null;
}

/** Escucha solo los eventos de la corrida `runId`: su progreso (lote N de M) y su final. */
export function listenRun(runId: string, onStep: (s: RunStep) => void): { ready: Promise<void>; done: Promise<Finished>; stop: () => void } {
  let resolve: (f: Finished) => void = () => undefined;
  const done = new Promise<Finished>((r) => (resolve = r));
  const subs: Promise<UnlistenFn>[] = [
    onFinished((f) => {
      if (f.runId !== runId) return;
      if (current === runId) current = null;
      resolve(f);
    }),
    onProgress((p) => {
      if (p.runId === runId) onStep({ kind: "running", lot: Math.max(1, p.lot), total: p.lotsTotal });
    }),
  ];
  const ready = Promise.all(subs).then(() => undefined);
  return { ready, done, stop: () => subs.forEach((u) => void u.then((f) => f()).catch(() => undefined)) };
}

/** Las dependencias reales del pipeline sin interfaz: el motor por `api`, sin contraseñas. */
export function appRunnerDeps(o: { onStep: (s: RunStep) => void; stopped: () => boolean }): RunnerDeps {
  return {
    analyze: (paths) => api.analyzePdfs(paths, {}),
    detectBlank: (paths, sensitivity) => api.detectBlankPages(paths, {}, sensitivity),
    plan: (docs, config, order, descending) => api.planLots(docs, config, order, descending),
    destExists: (dest) => api.dirStatus(dest).then((s) => s.exists && s.local),
    estimateSpace: (req) => api.estimateSpace(req),
    startMerge: async (req) => {
      // Se marca antes de lanzar: un final muy rápido ya la encuentra y la limpia.
      current = req.runId ?? null;
      try {
        await api.startMerge(req);
      } catch (e) {
        current = null;
        throw e;
      }
    },
    finished: (runId) => listenRun(runId, o.onStep),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onQueued: (queued) => o.onStep(queued ? { kind: "queued" } : { kind: "running", lot: 1, total: 0 }),
    stopped: o.stopped,
  };
}
