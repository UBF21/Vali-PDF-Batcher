import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { api, onFinished, onProgress } from "./api";
import { buildMergeRequest } from "./lots";
import type { DocInfo, Finished, OrderedPlan, PlanConfig, Progress, Settings } from "./types";

export type Phase = "idle" | "running" | "finished";
export type Batch = ReturnType<typeof useBatch>;

export function useBatch(settings: Settings) {
  const [paths, setPaths] = useState<string[]>([]);
  const [analyzed, setAnalyzed] = useState<DocInfo[]>([]);
  const [ordered, setOrdered] = useState<OrderedPlan | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const orderedRef = useRef(ordered);
  orderedRef.current = ordered;

  const config: PlanConfig = useMemo(
    () => ({ maxPages: settings.maxPages, maxBytes: settings.maxBytes, slackPercent: settings.slackPercent }),
    [settings.maxPages, settings.maxBytes, settings.slackPercent],
  );

  // Analiza solo cuando cambia la lista de archivos.
  useEffect(() => {
    if (phase !== "idle") return;
    if (paths.length === 0) {
      setAnalyzed([]);
      return;
    }
    let alive = true;
    setPreviewing(true);
    api
      .analyzePdfs(paths, {})
      .then((d) => alive && setAnalyzed(d))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setPreviewing(false));
    return () => {
      alive = false;
    };
  }, [paths, phase]);

  // Recalcula el plan al cambiar documentos, límites u orden (debounce de 150 ms).
  useEffect(() => {
    if (phase !== "idle") return;
    if (analyzed.length === 0) {
      setOrdered(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api
        .planLots(analyzed, config, settings.order, settings.descending)
        .then((o) => {
          if (!alive) return;
          setOrdered(o);
          setError(null);
        })
        .catch((e) => alive && setError(String(e)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [analyzed, config, settings.order, settings.descending, phase]);

  // Suscripción a eventos; si el componente se desmonta antes de que la promesa
  // resuelva, se cancela la escucha en cuanto llegue la función de baja.
  useEffect(() => {
    let cancelled = false;
    const unlisteners: UnlistenFn[] = [];
    const track = (p: Promise<UnlistenFn>) =>
      p
        .then((un) => {
          if (cancelled) un();
          else unlisteners.push(un);
        })
        .catch((e) => {
          if (!cancelled) setError(String(e));
        });
    track(onProgress((p) => !cancelled && setProgress(p)));
    track(
      onFinished((f) => {
        if (cancelled) return;
        setFinished(f);
        if (f.error) setError(f.error);
        setPhase("finished");
      }),
    );
    return () => {
      cancelled = true;
      unlisteners.forEach((un) => un());
    };
  }, []);

  const reset = useCallback(() => {
    setPaths([]);
    setAnalyzed([]);
    setOrdered(null);
    setProgress(null);
    setFinished(null);
    setPhase("idle");
  }, []);

  const addPaths = useCallback(
    async (raw: string[]) => {
      if (phase === "running" || raw.length === 0) return;
      try {
        const pdfs = await api.expandPaths(raw);
        if (pdfs.length === 0) {
          setError("No se encontraron archivos PDF en lo que seleccionaste.");
          return;
        }
        setError(null);
        if (phase === "finished") reset();
        setPaths((prev) => Array.from(new Set([...prev, ...pdfs])));
      } catch (e) {
        setError(String(e));
      }
    },
    [phase, reset],
  );

  const removePath = useCallback((path: string) => setPaths((p) => p.filter((x) => x !== path)), []);

  const start = useCallback(() => {
    const o = orderedRef.current;
    if (!o || o.plan.lots.length === 0 || !settings.destination) return;
    setError(null);
    setProgress(null);
    setFinished(null);
    setPhase("running");
    api.startMerge(buildMergeRequest(o.docs, o.plan, settings)).catch((e) => {
      setError(String(e));
      setPhase("idle");
    });
  }, [settings]);

  const cancel = useCallback(() => {
    api.cancelMerge().catch((e) => setError(String(e)));
  }, []);

  return {
    paths,
    docs: ordered?.docs ?? [],
    plan: ordered?.plan ?? null,
    phase,
    progress,
    finished,
    error,
    previewing,
    addPaths,
    removePath,
    clear: reset,
    start,
    cancel,
    reset,
  };
}
