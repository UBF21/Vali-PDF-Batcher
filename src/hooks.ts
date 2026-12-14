import i18next from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { api, onAnalyzeProgress, onFinished, onProgress } from "./api";
import { describeError } from "./errors";
import { buildMergeRequest, canStart, type EncryptSecret } from "./lots";
import { effectiveLookahead } from "./settings";
import { useBlankPages } from "./hooks/useBlankPages";
import { useProgressDwell } from "./hooks/useProgressDwell";
import { moveInOrder, moveToLot as moveToLotOrder } from "./manualOrder";
import type { AnalyzeProgress, ConflictFile, DocInfo, DocStatus, Finished, LeftOut, OrderedPlan, PlanConfig, Settings, SpaceCheck } from "./types";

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

/** Avisa al historial de la unión que acaba de terminar; lo que falle aquí no afecta a la unión. */
/** Una corrida de esta ventana: su identidad es la que el motor repite en cada evento. */
interface OwnRun {
  startedAt: number;
  settings: Settings;
  leftOut: LeftOut[];
  runId: string;
}

/**
 * ¿El evento es de la corrida propia? Con identidad, solo si coincide; sin ella (motor o pruebas antiguos) solo si hay una
 * corrida propia en curso. Sin corrida propia, cualquier evento es ajeno.
 */
export function isOwnEvent(eventRunId: string | undefined, own: { runId: string } | null): boolean {
  if (!own) return false;
  return eventRunId === undefined || eventRunId === own.runId;
}

function reportRun(f: Finished, runRef: { current: OwnRun | null }, cb?: (f: Finished, run: RunInfo) => void) {
  const run = runRef.current;
  runRef.current = null;
  if (!cb || !run) return;
  try {
    cb(f, { ...run, durationMs: Math.max(0, Date.now() - run.startedAt) });
  } catch {
    // El registro es accesorio: no debe tumbar el resultado de la unión.
  }
}

export type Phase = "idle" | "running" | "finished";
interface Analysis {
  paths: string[];
  docs: DocInfo[];
}
interface Planned {
  analysis: Analysis;
  /** Los documentos con sus páginas omitidas con los que se calculó (si cambian, el plan está desfasado). */
  source: DocInfo[];
  config: PlanConfig;
  order: Settings["order"];
  descending: boolean;
  ordered: OrderedPlan;
}
export type Batch = ReturnType<typeof useBatch>;

/** Lo que hace falta para deshacer un quitado de documentos de la lista. */
export interface RemovalSnapshot {
  /** La lista completa antes de quitar (para devolver cada uno a su posición). */
  before: string[];
  removed: string[];
  passwords: Record<string, string>;
}

/** La lista actual con lo quitado de vuelta en su posición original; lo agregado después se queda y sigue en su orden. */
export function restoreInOrder(before: string[], removed: string[], current: string[]): string[] {
  const back = new Set(removed);
  const keep = new Set(current);
  const merged = before.filter((p) => back.has(p) || keep.has(p));
  const known = new Set(merged);
  return [...merged, ...current.filter((p) => !known.has(p))];
}

/** Lo que se sabe de una unión al terminar: cuándo empezó, cuánto tardó, con qué reglas y qué pendientes quedaron fuera. */
export interface RunInfo {
  startedAt: number;
  durationMs: number;
  settings: Settings;
  leftOut: LeftOut[];
}

/** `onRunFinished` se llama una vez por unión terminada (también con avisos, fallo o cancelación); un fallo suyo nunca rompe la unión. */
export function useBatch(settings: Settings, onRunFinished?: (f: Finished, run: RunInfo) => void) {
  const [paths, setPaths] = useState<string[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useProgressDwell();
  const [finished, setFinished] = useState<Finished | null>(null);
  // Pendientes que NO entraron en la última unión (sin contraseñas): para el resultado, el reporte y «Reintentar pendientes».
  const [leftOut, setLeftOut] = useState<LeftOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [analysisFailed, setAnalysisFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [rawAnalyzeProgress, setAnalyzeProgress] = useState<AnalyzeProgress | null>(null);
  // Error de la verificación de duplicados: aparte, para que el recálculo del plan no lo borre.
  const [dupError, setDupError] = useState<string | null>(null);
  // Motivo por el que no pudo empezar la unión: aparte, porque volver a reposo recalcula el plan y eso borraría `error`.
  const [startError, setStartError] = useState<string | null>(null);
  const [dupGroups, setDupGroups] = useState<{ key: string; groups: string[][] } | null>(null);
  // Contraseñas aceptadas (ruta → contraseña). SOLO en memoria de la sesión (§6.5): nunca a ajustes, store, historial ni reporte.
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const runningRef = useRef(false);
  // Datos de la unión en curso y callback vigente: el listener de eventos se registra una sola vez.
  const runRef = useRef<OwnRun | null>(null);
  const onRunRef = useRef(onRunFinished);
  onRunRef.current = onRunFinished;
  // Documentos ya analizados por ruta: quitar un archivo no obliga a reanalizar los demás.
  const docCache = useRef(new Map<string, DocInfo>());
  // Grupos de duplicados por conjunto de rutas: no se repite la llamada si la lista no cambió.
  const dupCache = useRef(new Map<string, { paths: Set<string>; groups: string[][] }>());
  const analyzed = useMemo(() => analysis?.docs ?? [], [analysis]);
  const ordered = planned?.ordered ?? null;
  // Páginas en blanco (spec C): solo hace algo con la función encendida; el plan se calcula con las páginas que quedan.
  const blank = useBlankPages(analysis, settings, passwords);
  const planDocs = useMemo(() => blank.applyTo(analyzed), [blank.applyTo, analyzed]);

  const lookahead = effectiveLookahead(settings);
  const config: PlanConfig = useMemo(
    () => ({
      maxPages: settings.maxPages,
      maxBytes: settings.maxBytes,
      slackPercent: settings.slackPercent,
      exceedsIgnoresSlack: settings.exceedsIgnoresSlack,
      splitOversized: settings.splitOversized,
      fillLookahead: lookahead,
    }),
    [settings.maxPages, settings.maxBytes, settings.slackPercent, settings.exceedsIgnoresSlack, settings.splitOversized, lookahead],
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

  // Grupos de contenido idéntico vigentes (2 o más rutas presentes), cada uno en el orden de la lista. Vacío si la verificación está
  // apagada o el análisis de duplicados aún no corresponde a la lista actual.
  const duplicateGroups = useMemo(() => {
    if (!settings.checkDuplicates || !analysis || !dupGroups) return [];
    const okPaths = analysis.docs.filter((d) => d.status === "ok").map((d) => d.path);
    if (dupGroups.key !== JSON.stringify(okPaths)) return [];
    const index = new Map(analysis.paths.map((p, i) => [p, i]));
    return dupGroups.groups.map((g) => g.filter((p) => index.has(p)).sort((a, b) => index.get(a)! - index.get(b)!)).filter((g) => g.length > 1);
  }, [settings.checkDuplicates, analysis, dupGroups]);
  // Copias: todo miembro de un grupo salvo el primero según el orden de la lista.
  const duplicates = useMemo(() => new Set(duplicateGroups.flatMap((g) => g.slice(1))), [duplicateGroups]);

  // Cambiar la lista de documentos descarta el aviso de un inicio fallido (ya no se refiere a lo mismo).
  useEffect(() => setStartError(null), [paths]);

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
        .planLots(planDocs, config, settings.order, settings.descending)
        .then((o) => {
          if (!alive) return;
          setPlanned({ analysis: source, source: planDocs, config, order: settings.order, descending: settings.descending, ordered: o });
          setError(null);
        })
        .catch((e) => alive && setError(describeError(e)));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [analysis, analyzed, planDocs, config, settings.order, settings.descending, phase]);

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
    track(onProgress((p) => !cancelled && isOwnEvent(p.runId, runRef.current) && setProgress(p)));
    track(onAnalyzeProgress((p) => !cancelled && setAnalyzeProgress(p)));
    track(
      onFinished((f) => {
        if (cancelled || !isOwnEvent(f.runId, runRef.current)) return;
        runningRef.current = false;
        reportRun(f, runRef, onRunRef.current);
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
    planned.source === planDocs &&
    planned.config === config &&
    planned.order === settings.order &&
    planned.descending === settings.descending;

  const reset = useCallback(() => {
    setPaths([]);
    setPasswords({});
    docCache.current.clear();
    setAnalysisFailed(false);
    runningRef.current = false;
    setAnalysis(null);
    setPlanned(null);
    setProgress(null);
    setFinished(null);
    setLeftOut([]);
    setError(null);
    setPhase("idle");
  }, []);

  const addPaths = useCallback(
    async (raw: string[]) => {
      if (phase === "running" || raw.length === 0) return;
      try {
        const pdfs = await api.expandPaths(raw, settings.includeSubfolders);
        if (pdfs.length === 0) {
          setError(i18next.t("hooksMsg.noPdfs"));
          return;
        }
        setError(null);
        if (phase === "finished") reset();
        setPaths((prev) => Array.from(new Set([...prev, ...pdfs])));
      } catch (e) {
        setError(describeError(e));
      }
    },
    [phase, reset, settings.includeSubfolders],
  );

  const removePaths = useCallback((gone: string[]) => {
    const out = new Set(gone);
    setPaths((p) => p.filter((x) => !out.has(x)));
    setPasswords((pw) => {
      if (!gone.some((g) => g in pw)) return pw;
      return Object.fromEntries(Object.entries(pw).filter(([k]) => !out.has(k)));
    });
  }, []);
  const removePath = useCallback((path: string) => removePaths([path]), [removePaths]);

  // Lo último que había en la lista, para poder deshacer un quitado (solo memoria; las contraseñas nunca salen de aquí).
  const latestPaths = useRef<string[]>([]);
  const latestPasswords = useRef<Record<string, string>>({});
  latestPaths.current = paths;
  latestPasswords.current = passwords;

  /** Quita documentos y devuelve lo necesario para devolverlos a su sitio; null si no había nada que quitar. */
  const removeWithUndo = useCallback(
    (gone: string[]): RemovalSnapshot | null => {
      const out = new Set(gone);
      const removed = latestPaths.current.filter((p) => out.has(p));
      if (removed.length === 0) return null;
      const snapshot: RemovalSnapshot = {
        before: latestPaths.current,
        removed,
        passwords: Object.fromEntries(Object.entries(latestPasswords.current).filter(([k]) => out.has(k))),
      };
      removePaths(removed);
      return snapshot;
    },
    [removePaths],
  );

  /** Devuelve lo quitado a su lugar original. No toca lo que se haya agregado después. */
  const restorePaths = useCallback((snapshot: RemovalSnapshot) => {
    setPaths((current) => restoreInOrder(snapshot.before, snapshot.removed, current));
    setPasswords((pw) => ({ ...snapshot.passwords, ...pw }));
  }, []);

  /** Orden manual (spec §5.2): sube (-1) o baja (+1) un documento entre los que van en los lotes. Solo con el criterio «manual». */
  const movePath = useCallback(
    (path: string, delta: -1 | 1) => {
      if (settings.order !== "manual" || !ordered) return;
      const movable = new Set(ordered.plan.lots.flatMap((l) => l.docs.map((i) => ordered.docs[i].path)));
      setPaths((p) => moveInOrder(p, path, delta, movable));
    },
    [settings.order, ordered],
  );

  /** Orden manual: reubica documentos junto a un lote (el plan, secuencial, decide en cuál acaban). Devuelve false si no se puede. */
  const moveToLot = useCallback(
    (moved: string[], toLot: number): boolean => {
      if (settings.order !== "manual" || !ordered) return false;
      const lots = ordered.plan.lots.map((l) => l.docs.map((i) => ordered.docs[i].path));
      setPaths((p) => moveToLotOrder(p, moved, toLot, lots));
      return true;
    },
    [settings.order, ordered],
  );

  /** Guarda en la caché los documentos que ahora abren y recuerda su contraseña; devuelve cuántos. */
  const applyUnlocked = useCallback((results: DocInfo[], sent: Record<string, string>) => {
    const cache = docCache.current;
    const accepted: Record<string, string> = {};
    for (const d of results) {
      // Un documento quitado mientras tanto no vuelve a entrar.
      if (!cache.has(d.path) || d.status !== "ok") continue;
      cache.set(d.path, d);
      accepted[d.path] = sent[d.path];
    }
    const n = Object.keys(accepted).length;
    if (n > 0) setPasswords((pw) => ({ ...pw, ...accepted }));
    return n;
  }, []);

  /** Vuelve a publicar el análisis con la caché al día: eso recalcula el plan. */
  const republish = useCallback(() => {
    const cache = docCache.current;
    setAnalysis((a) => (a ? { paths: a.paths, docs: a.docs.map((d) => cache.get(d.path) ?? d) } : a));
  }, []);

  /** Prueba una contraseña en un documento cifrado; devuelve su estado resultante (sin límite de intentos). */
  const tryPassword = useCallback(
    async (path: string, password: string): Promise<DocStatus> => {
      const before = docCache.current.get(path)?.status ?? "needsPassword";
      if (phase !== "idle") return before;
      const sent = { [path]: password };
      try {
        const [doc] = await api.analyzePdfs([path], sent);
        if (!doc || !docCache.current.has(path)) return before;
        // wrongPassword también se guarda: la fila pasa de «necesita» a «incorrecta».
        docCache.current.set(path, doc);
        applyUnlocked([doc], sent);
        republish();
        return doc.status;
      } catch (e) {
        setError(describeError(e));
        return before;
      }
    },
    [phase, applyUnlocked, republish],
  );

  /**
   * Prueba una contraseña común contra todos los pendientes cifrados; devuelve cuántos se desbloquearon.
   * Los que no la aceptan quedan EXACTAMENTE como estaban: el backend respondería wrongPassword a todos,
   * pero un documento que el usuario nunca probó por su cuenta debe seguir en «Necesita contraseña», no en «incorrecta».
   */
  const applyPasswordToAll = useCallback(
    async (password: string): Promise<number> => {
      if (phase !== "idle") return 0;
      const targets = (analysis?.docs ?? []).filter((d) => d.status === "needsPassword" || d.status === "wrongPassword").map((d) => d.path);
      if (targets.length === 0) return 0;
      const sent = Object.fromEntries(targets.map((p) => [p, password]));
      try {
        const n = applyUnlocked(await api.analyzePdfs(targets, sent), sent);
        if (n > 0) republish();
        return n;
      } catch (e) {
        setError(describeError(e));
        return 0;
      }
    },
    [phase, analysis, applyUnlocked, republish],
  );

  // Algún lote incluye un cifrado de origen (clave de apertura desbloqueada o solo de permisos): la salida no se cifra (§6.4).
  const hasEncryptedSource = useMemo(
    () =>
      !!ordered &&
      ordered.plan.lots.some((l) => l.docs.some((i) => !!passwords[ordered.docs[i]?.path] || !!ordered.docs[i]?.readOnly)),
    [ordered, passwords],
  );

  // Archivos del destino que «Sobrescribir» reemplazaría: mientras no sea `null` se espera la decisión de la persona.
  const [overwriteAsk, setOverwriteAsk] = useState<ConflictFile[] | null>(null);
  // La unión no cabe en el disco: mientras no sea `null` se espera la decisión (solo se ofrece seguir si no es crítico).
  const [spaceAsk, setSpaceAsk] = useState<SpaceCheck | null>(null);
  // Hay una consulta de conflictos en vuelo: un segundo clic no lanza otra.
  const checkingRef = useRef(false);

  // Falta pedir la clave del cifrado de salida: mientras sea `true` la interfaz muestra el diálogo. La clave NO se guarda aquí.
  const [encryptAsk, setEncryptAsk] = useState(false);

  const launch = useCallback((secret?: EncryptSecret) => {
    if (runningRef.current || !ordered || !settings.destination) return;
    // Con el cifrado pedido, jamás se une en claro por un descuido: sin clave no se lanza nada.
    if (settings.encryptOutput && !(secret?.user || secret?.owner)) {
      setStartError(i18next.t("encrypt.missing"));
      return;
    }
    if (!canStart({ phase, previewing, planPending: !ready, lotsCount: ordered.plan.lots.length })) return;
    const o = ordered;
    runningRef.current = true;
    const left = o.plan.pending.map((i) => ({ path: o.docs[i].path, name: o.docs[i].name, status: o.docs[i].status }));
    const runId = crypto.randomUUID();
    runRef.current = { startedAt: Date.now(), settings, leftOut: left, runId };
    setLeftOut(left);
    setError(null);
    setStartError(null);
    setProgress(null);
    setFinished(null);
    setPhase("running");
    api.startMerge({ ...buildMergeRequest(o.docs, o.plan, settings, passwords, blank.marked, secret), runId }).catch((e) => {
      runningRef.current = false;
      runRef.current = null;
      setStartError(describeError(e));
      setPhase("idle");
    });
  }, [settings, ordered, ready, phase, previewing, passwords, blank.marked]);

  /**
   * Inicia la unión. Con la política «sobrescribir» primero pregunta al motor qué archivos del destino se reemplazarían y,
   * si hay alguno, espera la confirmación explícita (`overwriteAsk`); si la consulta falla no se sobrescribe nada.
   */
  /**
   * Último paso antes de unir: pregunta al motor si la unión cabe en el disco. Si no cabe, espera la decisión (`spaceAsk`); si no se
   * puede medir o la consulta falla, no bloquea (el motor vuelve a comprobarlo lote a lote y se detiene limpiamente si de verdad falta).
   */
  /** Último paso antes de unir: con el cifrado pedido se abre el diálogo de la clave; si no, se une directamente. */
  const proceed = useCallback(() => {
    if (settings.encryptOutput) setEncryptAsk(true);
    else launch();
  }, [settings.encryptOutput, launch]);

  const checkSpaceThenLaunch = useCallback(async () => {
    if (!ordered) return;
    const check = await Promise.resolve()
      .then(() => api.estimateSpace(buildMergeRequest(ordered.docs, ordered.plan, settings, passwords, blank.marked)))
      .catch(() => null);
    if (check && !check.ok) setSpaceAsk(check);
    else proceed();
  }, [ordered, settings, passwords, blank.marked, proceed]);

  const start = useCallback(() => {
    if (runningRef.current || checkingRef.current || !ordered || !settings.destination) return;
    if (!canStart({ phase, previewing, planPending: !ready, lotsCount: ordered.plan.lots.length })) return;
    checkingRef.current = true;
    setStartError(null);
    const conflicts = settings.conflict === "overwrite" ? api.listConflicts(buildMergeRequest(ordered.docs, ordered.plan, settings, passwords, blank.marked)) : Promise.resolve([]);
    conflicts
      .then((files) => (files.length > 0 ? setOverwriteAsk(files) : checkSpaceThenLaunch()))
      .catch((e) => setStartError(describeError(e)))
      .finally(() => {
        checkingRef.current = false;
      });
  }, [settings, ordered, ready, phase, previewing, passwords, blank.marked, checkSpaceThenLaunch]);

  const confirmOverwrite = useCallback(() => {
    setOverwriteAsk(null);
    void checkSpaceThenLaunch();
  }, [checkSpaceThenLaunch]);
  const cancelOverwrite = useCallback(() => setOverwriteAsk(null), []);
  const confirmSpace = useCallback(() => {
    // «Unir de todos modos»: nunca con un faltante crítico.
    if (spaceAsk?.critical) return;
    setSpaceAsk(null);
    proceed();
  }, [spaceAsk, proceed]);
  const cancelSpace = useCallback(() => setSpaceAsk(null), []);
  /** La persona escribió la clave: se lanza con ella y no queda en ninguna parte. */
  const confirmEncrypt = useCallback(
    (secret: EncryptSecret) => {
      setEncryptAsk(false);
      launch(secret);
    },
    [launch],
  );
  const cancelEncrypt = useCallback(() => setEncryptAsk(false), []);

  /** Vuelve a leer los documentos que otro programa tenía abiertos (sin tocar el resto de la lista). */
  const retryInUse = useCallback(async () => {
    if (phase !== "idle") return;
    const targets = (analysis?.docs ?? []).filter((d) => d.status === "inUse").map((d) => d.path);
    if (targets.length === 0) return;
    try {
      const fresh = await api.analyzePdfs(targets, Object.fromEntries(targets.filter((p) => passwords[p]).map((p) => [p, passwords[p]])));
      for (const d of fresh) if (docCache.current.has(d.path)) docCache.current.set(d.path, d);
      republish();
    } catch (e) {
      setError(describeError(e));
    }
  }, [phase, analysis, passwords, republish]);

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

  /**
   * Tras una unión con pendientes fuera: vuelve a la revisión con SOLO esos documentos (ya analizados, sin releerlos).
   * Las contraseñas desbloqueadas de los que vuelven se conservan; las de los que ya se unieron se olvidan.
   */
  const retryPending = useCallback(() => {
    if (phase !== "finished") return;
    // Vuelven los pendientes y los documentos de los lotes que fallaron al escribirse (los sellados no se tocan).
    const failed = (finished?.results ?? []).filter((r) => r.status === "failed").flatMap((r) => (r.docs ?? []).map((d) => d.path));
    const back = Array.from(new Set([...leftOut.map((l) => l.path), ...failed]));
    const keep = new Set(back);
    for (const p of Array.from(docCache.current.keys())) if (!keep.has(p)) docCache.current.delete(p);
    setPasswords((pw) => Object.fromEntries(Object.entries(pw).filter(([k]) => keep.has(k))));
    setPaths(back);
    setAnalysis(null);
    setPlanned(null);
    setProgress(null);
    setFinished(null);
    setLeftOut([]);
    setError(null);
    setAnalysisFailed(false);
    setPhase("idle");
  }, [phase, leftOut, finished]);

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
    leftOut,
    error: error ?? startError ?? dupError ?? blank.error,
    previewing,
    analyzeProgress: previewing ? rawAnalyzeProgress : null,
    duplicates,
    analysisFailed,
    ready,
    /** Contraseñas de sesión de los documentos desbloqueados (solo memoria): para pedir su miniatura. */
    passwords,
    addPaths,
    removePath,
    movePath,
    moveToLot,
    removePaths,
    removeWithUndo,
    restorePaths,
    duplicateGroups,
    /** Páginas en blanco: detección, lo que se omite y la confirmación de la hoja de revisión. */
    blank,
    duplicatePaths: useMemo(() => [...duplicates], [duplicates]),
    retryPending,
    removeDuplicates,
    tryPassword,
    applyPasswordToAll,
    hasEncryptedSource,
    retry,
    clear: reset,
    start,
    /** Archivos que «Sobrescribir» reemplazaría y espera confirmación; `null` si no hay nada pendiente de confirmar. */
    overwriteAsk,
    confirmOverwrite,
    cancelOverwrite,
    /** La unión no cabe en el disco y espera la decisión; `null` si no hay nada pendiente. */
    spaceAsk,
    confirmSpace,
    cancelSpace,
    /** Hay que pedir la clave del cifrado de salida (diálogo); la clave solo pasa por `confirmEncrypt`. */
    encryptAsk,
    confirmEncrypt,
    cancelEncrypt,
    retryInUse,
    cancel,
    pause,
    reset,
  };
}
