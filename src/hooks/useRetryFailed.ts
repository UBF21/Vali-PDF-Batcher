import { useCallback, useMemo, useRef, useState, type MutableRefObject } from "react";
import { api } from "../api";
import { describeError } from "../errors";
import type { OwnRun } from "../hooks";
import type { EncryptSecret } from "../lots";
import { MAX_RETRIES, buildRetryRequest, hasSecret, mergeFinished, needsSecret, retryableLots, withoutSecrets, type LastRun } from "../retry";
import type { ConflictFile, Finished, LeftOut, MergeRequest, Settings } from "../types";
import { newId } from "../versioned";

/** Lo que el reintento necesita de quien lo aloja (`useBatch`): su estado de corrida y cómo mostrar que arranca o que no pudo. */
interface Deps {
  phase: "idle" | "running" | "finished";
  finished: Finished | null;
  runningRef: MutableRefObject<boolean>;
  runRef: MutableRefObject<OwnRun | null>;
  /** El reintento empieza: se vacía el progreso y se pasa a «en curso». */
  onStart: () => void;
  /** El reintento no pudo empezar: se vuelve al resultado. */
  onStartFailed: () => void;
  /** Falta la clave del cifrado de salida: se abre el diálogo (la clave no se guarda en ningún sitio). */
  askKey: () => void;
  /** Hay archivos que se sobrescribirían: se pide confirmación. */
  askOverwrite: (files: ConflictFile[]) => void;
}

/** Lo que se recuerda de la corrida original para el historial: una sola entrada, actualizada con cada reintento. */
interface RunMeta {
  entryId: string;
  startedAt: number;
  durationMs: number;
  settings: Settings;
  leftOut: LeftOut[];
}

/** Un reintento que espera una decisión de la persona: la clave de cifrado o la confirmación de sobrescribir. */
interface Waiting {
  stage: "key" | "overwrite";
  secret?: EncryptSecret;
}

/**
 * Reintento verificable de lotes fallidos (spec I §3.4): re-ejecuta SOLO los lotes `failed` de la última corrida con su identidad,
 * sin volver a la revisión, y funde el resultado con el anterior. La petición guardada vive solo en memoria y sin claves de cifrado.
 */
export function useRetryFailed(deps: Deps) {
  // Las dependencias cambian en cada render: las funciones de abajo leen siempre las vigentes y así su identidad es estable.
  const live = useRef(deps);
  live.current = deps;
  const last = useRef<LastRun | null>(null);
  const meta = useRef<RunMeta | null>(null);
  const waiting = useRef<Waiting | null>(null);
  const attemptsRef = useRef(0);
  const [attempts, setAttempts] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Lotes que se están reintentando ahora (la escena de progreso solo muestra esos); `null` fuera de un reintento.
  const [active, setActive] = useState<number[] | null>(null);

  /** Guarda la petición de una corrida que arranca (sin claves) y reinicia el contador de reintentos. */
  const remember = useCallback((request: MergeRequest, run: OwnRun) => {
    last.current = { request: withoutSecrets(request), runId: run.runId, stamp: "" };
    meta.current = { entryId: run.entryId, startedAt: run.startedAt, durationMs: 0, settings: run.settings, leftOut: run.leftOut };
    waiting.current = null;
    attemptsRef.current = 0;
    setAttempts(0);
    setError(null);
  }, []);

  const forget = useCallback(() => {
    last.current = null;
    meta.current = null;
    waiting.current = null;
    attemptsRef.current = 0;
    setAttempts(0);
    setError(null);
  }, []);

  /** El resultado que se muestra al terminar una corrida: el de siempre, o el fusionado si era un reintento. */
  const settle = useCallback((f: Finished, run: OwnRun | null): Finished => {
    setActive(null);
    const m = meta.current;
    if (m && run?.entryId === m.entryId) m.durationMs = (run.priorMs ?? 0) + Math.max(0, Date.now() - (run.began ?? run.startedAt));
    if (!run?.retry) {
      if (last.current && f.startedAt) last.current.stamp = f.startedAt;
      return f;
    }
    return mergeFinished(run.retry.base, f, run.retry.attempt, run.retry.requested);
  }, []);

  const start = useCallback(
    (request: MergeRequest, base: Finished, attempt: number, lots: number[]) => {
      const d = live.current;
      const m = meta.current;
      if (!m) return;
      const requested = lots.length;
      d.runningRef.current = true;
      d.runRef.current = { startedAt: m.startedAt, began: Date.now(), priorMs: m.durationMs, settings: m.settings, leftOut: m.leftOut, runId: request.runId ?? "", entryId: m.entryId, retry: { base, attempt, requested } };
      attemptsRef.current = attempt;
      setAttempts(attempt);
      setError(null);
      setActive(lots);
      d.onStart();
      api.startMerge(request).catch((e) => {
        d.runningRef.current = false;
        d.runRef.current = null;
        // Un reintento que no llegó a empezar no gasta uno de los cinco.
        attemptsRef.current = attempt - 1;
        setAttempts(attempt - 1);
        setError(describeError(e));
        setActive(null);
        d.onStartFailed();
      });
    },
    [],
  );

  /** Antes de lanzar: con «sobrescribir», avisa de lo que se reemplazaría. `true` si hay que esperar la confirmación. */
  const askIfOverwriting = useCallback(
    async (request: MergeRequest, secret?: EncryptSecret): Promise<boolean> => {
      if (request.conflict !== "overwrite") return false;
      const files = await api.listConflicts(request);
      if (files.length === 0) return false;
      waiting.current = { stage: "overwrite", secret };
      live.current.askOverwrite(files);
      return true;
    },
    [],
  );

  const retryFailed = useCallback(
    async (secret?: EncryptSecret, confirmed = false) => {
      const d = live.current;
      const run = last.current;
      const base = d.finished;
      if (!run || !base || d.phase !== "finished" || d.runningRef.current || attemptsRef.current >= MAX_RETRIES) return;
      const lots = retryableLots(base.results);
      if (lots.length === 0) return;
      if (needsSecret(run) && !hasSecret(secret)) {
        waiting.current = { stage: "key" };
        d.askKey();
        return;
      }
      waiting.current = null;
      const attempt = attemptsRef.current + 1;
      const request = buildRetryRequest(run, lots, attempt, newId(), secret);
      try {
        if (!confirmed && (await askIfOverwriting(request, secret))) return;
      } catch (e) {
        setError(describeError(e));
        return;
      }
      start(request, base, attempt, lots);
    },
    [askIfOverwriting, start],
  );

  /** La persona confirmó sobrescribir: se lanza con la clave que ya había dado (solo vive aquí, entre el diálogo y el lanzamiento). */
  const resume = useCallback(() => {
    const w = waiting.current;
    waiting.current = null;
    if (w?.stage === "overwrite") void retryFailed(w.secret, true);
  }, [retryFailed]);
  const discard = useCallback(() => {
    waiting.current = null;
  }, []);

  const waitingFor = useCallback(() => waiting.current?.stage ?? null, []);
  const hasLast = useCallback(() => last.current !== null, []);
  return useMemo(
    () => ({ attempts, error, active, remember, forget, settle, retryFailed, resume, discard, waitingFor, hasLast }),
    [attempts, error, active, remember, forget, settle, retryFailed, resume, discard, waitingFor, hasLast],
  );
}
