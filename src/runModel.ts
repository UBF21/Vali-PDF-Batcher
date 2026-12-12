import type { DocInfo, Plan, Progress } from "./types";

export type RunLotStatus = "pending" | "active" | "paused" | "sealed" | "skipped" | "failed";

export interface RunLotView {
  n: number;
  pages: number;
  docs: number;
  bytes: number;
  status: RunLotStatus;
  /** Páginas de cada documento del lote, en orden (vacío si no se conocen). */
  docPages?: number[];
}

/** Dónde está la unión según lo que el motor ha anunciado de verdad (`Progress.phase`). */
export type RunStage = "waiting" | "analyze" | "group" | "merge" | "save";

export interface RunModel {
  lots: RunLotView[];
  /** Lote en curso o recién tratado (null mientras se verifica/agrupa, al guardar o si aún no hay progreso). */
  current: RunLotView | null;
  /** Documentos y páginas ya unidos dentro del lote en curso. */
  docsInLot: number;
  pagesInLot: number;
  /** Documentos pasados por el motor hasta ahora (índice global del último = docsDone - 1); cuenta también los de lotes fallidos. */
  docsDone: number;
  /** Documentos y páginas que de verdad quedaron unidos (lotes sellados + lo hecho del lote en curso). */
  docsJoined: number;
  pagesJoined: number;
  /** Documentos que no entraron en ningún lote y requieren atención (protegidos, dañados…). */
  pending: number;
  totalDocs: number;
  totalPages: number;
  sealed: number;
  failed: number;
  skipped: number;
  /** El lote en curso acaba de sellarse (fase «seal» con desenlace sellado). */
  sealing: boolean;
  stage: RunStage;
  /** Fase concreta anunciada por el motor (null sin progreso). */
  phase: string | null;
}

const MERGING = new Set(["merge", "index"]);
const CLOSING = new Set(["save", "originals", "reports"]);

function stageOf(phase: string | null): RunStage {
  if (phase === null) return "waiting";
  if (phase === "analyze" || phase === "group") return phase;
  return CLOSING.has(phase) ? "save" : "merge";
}

/**
 * Deriva el estado de cada lote del plan y del progreso en vivo. El motor dice qué desenlace tuvo cada lote ya tratado
 * (`outcomes`: sellado, omitido o fallido) y qué fase está anunciando, así que nada se deduce por orden.
 */
export function deriveRun(progress: Progress | null, plan: Plan | null, paused: boolean, docs?: DocInfo[]): RunModel {
  const planLots = plan?.lots ?? [];
  const phase = progress?.phase ?? null;
  const stage = stageOf(phase);
  const outcomes = new Map((progress?.outcomes ?? []).map((o) => [o.n, o.status] as const));
  const curN = stage === "merge" ? (progress?.lot ?? 0) : 0;
  const merging = phase !== null && MERGING.has(phase);
  const sealing = phase === "seal" && outcomes.get(curN) === "sealed";
  let docsBefore = 0;
  let pagesBefore = 0;
  const lots = planLots.map((l): RunLotView => {
    const done = outcomes.get(l.n);
    const status: RunLotStatus = done ?? (l.n === curN && merging ? (paused ? "paused" : "active") : "pending");
    if (curN > 0 && l.n < curN) {
      docsBefore += l.docs.length;
      pagesBefore += l.pages;
    }
    const docPages = docs ? l.docs.map((d) => docs[d]?.pages ?? 0) : undefined;
    return { n: l.n, pages: l.pages, docs: l.docs.length, bytes: l.estBytes, status, docPages };
  });
  const current = curN > 0 ? (lots.find((l) => l.n === curN) ?? null) : null;
  let docsInLot = 0;
  let pagesInLot = 0;
  if (current && progress) {
    if (sealing) {
      docsInLot = current.docs;
      pagesInLot = current.pages;
    } else if (current.status === "active" || current.status === "paused") {
      docsInLot = Math.max(0, Math.min(current.docs, progress.pdfsDone - docsBefore));
      pagesInLot = Math.max(0, Math.min(current.pages, progress.pagesDone - pagesBefore));
    }
  }
  const totalDocs = lots.reduce((a, l) => a + l.docs, 0);
  const count = (st: RunLotStatus) => lots.filter((l) => l.status === st).length;
  const sealedLots = lots.filter((l) => l.status === "sealed");
  const inLot = current && (current.status === "active" || current.status === "paused");
  return {
    lots,
    current,
    docsDone: stage === "merge" || stage === "save" ? Math.max(0, Math.min(totalDocs, progress?.pdfsDone ?? 0)) : 0,
    docsJoined: sealedLots.reduce((a, l) => a + l.docs, 0) + (inLot ? docsInLot : 0),
    pagesJoined: sealedLots.reduce((a, l) => a + l.pages, 0) + (inLot ? pagesInLot : 0),
    pending: plan?.pending.length ?? 0,
    docsInLot,
    pagesInLot,
    totalDocs,
    totalPages: lots.reduce((a, l) => a + l.pages, 0),
    sealed: progress?.lotsSealed ?? count("sealed"),
    failed: count("failed"),
    skipped: count("skipped"),
    sealing,
    stage,
    phase,
  };
}

/** Segundos restantes estimados; null mientras no haya datos suficientes para que sea fiable. */
export function etaSeconds(elapsed: number, pct01: number): number | null {
  if (elapsed < 3 || pct01 < 0.08 || pct01 >= 1) return null;
  return Math.round((elapsed * (1 - pct01)) / pct01);
}

export function clock(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Paso del indicador de fases según lo anunciado: -1 sin noticias, 0 Analizar, 1 Agrupar, 2 Unir, 3 Guardar. */
export function phaseOf(model: RunModel): -1 | 0 | 1 | 2 | 3 {
  switch (model.stage) {
    case "waiting":
      return -1;
    case "analyze":
      return 0;
    case "group":
      return 1;
    case "merge":
      return 2;
    case "save":
      return 3;
  }
}

/** Línea de estado (aria-live) con lo que de verdad está haciendo el motor. */
export function stageLine(progress: Progress | null, model: RunModel): string {
  if (!progress) return "Preparando…";
  switch (model.stage) {
    case "analyze":
      return progress.pdfsDone > 0 ? `Verificando documentos · ${progress.pdfsDone} de ${model.totalDocs}` : "Verificando documentos";
    case "group":
      return `Fijando ${model.lots.length} ${model.lots.length === 1 ? "lote" : "lotes"}`;
    case "save":
      return progress.phase === "originals" ? "Guardando · moviendo los originales" : progress.phase === "reports" ? "Guardando · escribiendo los reportes" : "Guardando el resultado";
    default:
      return `Lote ${progress.lot} de ${progress.lotsTotal}`;
  }
}
