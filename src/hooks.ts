import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { api, onAnalyzeProgress, onFinished, onProgress } from "./api";
import { describeError } from "./errors";
import { buildMergeRequest, canStart } from "./lots";
import type { AnalyzeProgress, DocInfo, Finished, OrderedPlan, PlanConfig, Progress, Settings } from "./types";

/** Valida la plantilla de nombre en el backend (con debounce); devuelve el motivo si no es válida. */
export function useTemplateCheck(template: string, overwrite: boolean): string | null {
  const key = `${overwrite ? "1" : "0"}|${template}`;
  const [result, setResult] = useState<{ key: string; error: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      api
        .checkTemplate(template, overwrite)
        .then(() => alive && setResult({ key, error: null }))
        // Fuera de la ventana Tauri no hay backend: no se bloquea nada.
        .catch((e) => alive && setResult({ key, error: typeof e === "string" ? e : null }));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, template, overwrite]);
  // Un resultado de una plantilla anterior no cuenta: mientras se valida no se bloquea ni se muestra nada.
  return result?.key === key ? result.error : null;
}

export type Phase = "idle" | "running" | "finished";
interface Analysis {
  paths: string[];
  docs: DocInfo[];
}
interface Planned {
  analysis: Analysis;
  config: PlanConfig;
  order: Settings["order"];
  descending: boolean;
  ordered: OrderedPlan;
}
export type Batch = ReturnType<typeof useBatch>;

export function useBatch(settings: Settings) {
  const [paths, setPaths] = useState<string[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [analysisFailed, setAnalysisFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [rawAnalyzeProgress, setAnalyzeProgress] = useState<AnalyzeProgress | null>(null);
  // Error de la verificación de duplicados: aparte, para que el recálculo del plan no lo borre.
  const [dupError, setDupError] = useState<string | null>(null);
  const [dupGroups, setDupGroups] = useState<{ key: string; groups: string[][] } | null>(null);
  const runningRef = useRef(false);
  // Documentos ya analizados por ruta: quitar un archivo no obliga a reanalizar los demás.
  const docCache = useRef(new Map<string, DocInfo>());
  // Grupos de duplicados por conjunto de rutas: no se repite la llamada si la lista no cambió.
  const dupCache = useRef(new Map<string, { paths: Set<string>; groups: string[][] }>());
  const analyzed = useMemo(() => analysis?.docs ?? [], [analysis]);
  const ordered = planned?.ordered ?? null;

  const config: PlanConfig = useMemo(
    () => ({
      maxPages: settings.maxPages,
      maxBytes: settings.maxBytes,
      slackPercent: settings.slackPercent,
      exceedsIgnoresSlack: settings.exceedsIgnoresSlack,
    }),
    [settings.maxPages, settings.maxBytes, settings.slackPercent, settings.exceedsIgnoresSlack],
  );

  // Analiza solo cuando cambia la lista de archivos.
  useEffect(() => {
    if (phase !== "idle") return;
    if (paths.length === 0) {
      setAnalysis(null);
      return;
    }
    const cache = docCache.current;
    const fresh = paths.filter((p) => !cache.has(p));
    const publish = () => setAnalysis({ paths, docs: paths.map((p) => cache.get(p)!) });
    setAnalysisFailed(false);
    if (fresh.length === 0) {
      publish();
      return;
    }
    let alive = true;
    setPreviewing(true);
    api
      .analyzePdfs(fresh, {})
      .then((d) => {
        if (!alive) return;
        d.forEach((doc) => cache.set(doc.path, doc));
        publish();
      })
      .catch((e) => {
        if (!alive) return;
        setAnalysisFailed(true);
        setError(describeError(e));
      })
      .finally(() => {
        if (!alive) return;
        setPreviewing(false);
        setAnalyzeProgress(null);
      });
    return () => {
      alive = false;
      setPreviewing(false);
    };
  }, [paths, phase, retryKey]);

  // Verifica duplicados por contenido (opcional); un fallo se muestra pero no bloquea Unir.
  useEffect(() => {
    setDupError(null);
    if (!settings.checkDuplicates || !analysis) return;
    const okPaths = analysis.docs.filter((d) => d.status === "ok").map((d) => d.path);
    if (okPaths.length < 2) return;
    const key = JSON.stringify(okPaths);
    const cached = dupCache.current.get(key);
    if (cached) {
      setDupGroups({ key, groups: cached.groups });
      return;
    }
    // Si la lista es un subconjunto de otra ya verificada (p. ej. tras quitar duplicados), el contenido
    // no ha cambiado: los grupos se derivan sin volver a leer los archivos.
    const wanted = new Set(okPaths);
    for (const prev of dupCache.current.values()) {
      if (okPaths.every((p) => prev.paths.has(p))) {
        const groups = prev.groups.map((g) => g.filter((p) => wanted.has(p))).filter((g) => g.length > 1);
        dupCache.current.set(key, { paths: wanted, groups });
        setDupGroups({ key, groups });
        return;
      }
    }
    let alive = true;
    api
      .findDuplicates(okPaths)
      .then((groups) => {
        dupCache.current.set(key, { paths: new Set(okPaths), groups });
        if (alive) setDupGroups({ key, groups });
      })
      .catch((e) => alive && setDupError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [analysis, settings.checkDuplicates]);

  // Copias: todo miembro de un grupo salvo el primero según el orden de la lista.
  const duplicates = useMemo(() => {
    const out = new Set<string>();
    if (!settings.checkDuplicates || !analysis || !dupGroups) return out;
    const okPaths = analysis.docs.filter((d) => d.status === "ok").map((d) => d.path);
    if (dupGroups.key !== JSON.stringify(okPaths)) return out;
    const index = new Map(analysis.paths.map((p, i) => [p, i]));
    for (const g of dupGroups.groups) {
      const present = g.filter((p) => index.has(p)).sort((a, b) => index.get(a)! - index.get(b)!);
      present.slice(1).forEach((p) => out.add(p));
    }
    return out;
  }, [settings.checkDuplicates, analysis, dupGroups]);

  // Recalcula el plan al cambiar documentos, límites u orden (debounce de 150 ms).
  useEffect(() => {
    if (phase !== "idle") return;
    if (analyzed.length === 0) {
      setPlanned(null);
      return;
    }
    const source = analysis;
    if (!source) return;
    let alive = true;
    const timer = setTimeout(() => {
      api
        .planLots(analyzed, config, settings.order, settings.descending)
        .then((o) => {
          if (!alive) return;
          setPlanned({ analysis: source, config, order: settings.order, descending: settings.descending, ordered: o });
          setError(null);
        })
        .catch((e) => alive && setError(describeError(e)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [analysis, analyzed, config, settings.order, settings.descending, phase]);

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
          if (!cancelled) setError(describeError(e));
        });
    track(onProgress((p) => !cancelled && setProgress(p)));
    track(onAnalyzeProgress((p) => !cancelled && setAnalyzeProgress(p)));
    track(
      onFinished((f) => {
        if (cancelled) return;
        runningRef.current = false;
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

  const ready =
    !!planned &&
    analysis !== null &&
    analysis.paths === paths &&
    planned.analysis === analysis &&
    planned.config === config &&
    planned.order === settings.order &&
    planned.descending === settings.descending;

  const reset = useCallback(() => {
    setPaths([]);
    docCache.current.clear();
    setAnalysisFailed(false);
    runningRef.current = false;
    setAnalysis(null);
    setPlanned(null);
    setProgress(null);
    setFinished(null);
    setError(null);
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
        setError(describeError(e));
      }
    },
    [phase, reset],
  );

  const removePath = useCallback((path: string) => setPaths((p) => p.filter((x) => x !== path)), []);

  const start = useCallback(() => {
    if (runningRef.current || !ordered || !settings.destination) return;
    if (!canStart({ phase, previewing, planPending: !ready, lotsCount: ordered.plan.lots.length })) return;
    const o = ordered;
    runningRef.current = true;
    setError(null);
    setProgress(null);
    setFinished(null);
    setPhase("running");
    api.startMerge(buildMergeRequest(o.docs, o.plan, settings)).catch((e) => {
      runningRef.current = false;
      setError(describeError(e));
      setPhase("idle");
    });
  }, [settings, ordered, ready, phase, previewing]);

  /** Devuelve false si el backend no aceptó la cancelación, para que la interfaz pueda volver a ofrecerla. */
  const cancel = useCallback(async () => {
    try {
      await api.cancelMerge();
      return true;
    } catch (e) {
      setError(describeError(e));
      return false;
    }
  }, []);

  /** Igual que cancel: false si el backend no aceptó la pausa (o la reanudación). */
  const pause = useCallback(async (paused: boolean) => {
    try {
      await api.pauseMerge(paused);
      return true;
    } catch (e) {
      setError(describeError(e));
      return false;
    }
  }, []);

  const removeDuplicates = useCallback(() => setPaths((p) => p.filter((x) => !duplicates.has(x))), [duplicates]);

  const retry = useCallback(() => {
    setError(null);
    setRetryKey((k) => k + 1);
  }, []);

  return {
    paths,
    docs: ordered?.docs ?? [],
    plan: ordered?.plan ?? null,
    phase,
    progress,
    finished,
    error: error ?? dupError,
    previewing,
    analyzeProgress: previewing ? rawAnalyzeProgress : null,
    duplicates,
    analysisFailed,
    ready,
    addPaths,
    removePath,
    removeDuplicates,
    retry,
    clear: reset,
    start,
    cancel,
    pause,
    reset,
  };
}
