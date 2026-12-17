import i18next from "i18next";
import { lotLabel } from "./recut";
import { runPace } from "./runPace";
import type { DocInfo, Plan, Progress } from "./types";

export type RunLotStatus = "pending" | "active" | "paused" | "sealed" | "skipped" | "failed";

export interface RunLotView {
  n: number;
  pages: number;
  docs: number;
  bytes: number;
  status: RunLotStatus;
  /** 1 = el lote del plan; 2.. = parte extra de un re-corte por peso (3b, 3c…). */
  part?: number;
  /** Cómo se llama: `3`, `3b`. */
  label?: string;
  /** Es una parte extra de un re-corte (su peso y sus páginas no se conocen hasta sellarla). */
  extra?: boolean;
  /** El motor está re-cortando este lote ahora mismo (su primer intento pesó más que el límite). */
  recutting?: boolean;
  /** Páginas de cada documento del lote, en orden (vacío si no se conocen). */
  docPages?: number[];
  /** Orden en que el motor dio su desenlace (0 = el primero en terminar); sin desenlace, no hay. */
  doneAt?: number;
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
  /** Partes extra de re-cortes por peso que ya existen (sellaron) o están por hacerse. */
  extraFrom?: number;
  /** Fase concreta anunciada por el motor (null sin progreso). */
  phase: string | null;
  /** Ritmo de la escena para el lote en curso (`runPace`): 1 en el primero, 1,7 en el último. */
  pace?: number;
}

const MERGING = new Set(["merge", "index", "recut", "encrypt", "verify"]);
const CLOSING = new Set(["save", "originals", "reports"]);

function stageOf(phase: string | null): RunStage {
  if (phase === null) return "waiting";
  if (phase === "analyze" || phase === "group") return phase;
  return CLOSING.has(phase) ? "save" : "merge";
}

const live = (st: RunLotStatus) => st === "active" || st === "paused";
const liveRow = (rows: RunLotView[], n: number) => rows.find((r) => r.n === n && live(r.status));
const lastRowOf = (rows: RunLotView[], n: number) => [...rows].reverse().find((r) => r.n === n);
/** Mayor parte con desenlace conocido del lote `n`. */
const lastPartOf = (progress: Progress | null, n: number): number => Math.max(1, ...(progress?.outcomes ?? []).filter((o) => o.n === n).map((o) => o.part ?? 1));

interface RowInput {
  planLots: Plan["lots"];
  docs: DocInfo[] | undefined;
  progress: Progress | null;
  curN: number;
  merging: boolean;
  paused: boolean;
  phase: string | null;
}

/**
 * Filas de la lista: cada lote del plan seguido de sus partes extra de re-cortes por peso (las que ya sellaron y, mientras el
 * lote en curso las espera, las que anuncia `extraLots`). Solo la primera fila sin desenlace del lote en curso está «activa».
 */
function buildRows({ planLots, docs, progress, curN, merging, paused, phase }: RowInput): { lots: RunLotView[]; extraFrom: number } {
  const marks = progress?.outcomes ?? [];
  const mark = (n: number, part: number) => marks.find((o) => o.n === n && (o.part ?? 1) === part)?.status;
  const knownExtra = marks.filter((o) => (o.part ?? 1) > 1).length;
  const waiting = Math.max(0, (progress?.extraLots ?? 0) - knownExtra);
  const rows: RunLotView[] = [];
  for (const l of planLots) {
    const docPages = docs ? l.docs.map((d) => docs[d]?.pages ?? 0) : undefined;
    const parts = [1, ...marks.filter((o) => o.n === l.n && (o.part ?? 1) > 1).map((o) => o.part ?? 1)];
    if (l.n === curN) {
      const top = Math.max(...parts);
      for (let i = 1; i <= waiting; i++) parts.push(top + i);
    }
    const group = parts.map((part): RunLotView => {
      const done = mark(l.n, part);
      const extra = part > 1;
      const at = marks.findIndex((o) => o.n === l.n && (o.part ?? 1) === part);
      return { n: l.n, pages: extra ? 0 : l.pages, docs: extra ? 0 : l.docs.length, bytes: extra ? 0 : l.estBytes, part, label: lotLabel(l.n, part), extra, recutting: false, status: done ?? "pending", docPages: extra ? undefined : docPages, doneAt: at >= 0 ? at : undefined };
    });
    const open = group.find((g) => mark(g.n, g.part ?? 1) === undefined);
    if (open && l.n === curN && merging) {
      open.status = paused ? "paused" : "active";
      open.recutting = phase === "recut";
    }
    rows.push(...group);
  }
  return { lots: rows, extraFrom: rows.filter((r) => r.extra === true).length };
}

/**
 * Deriva el estado de cada lote del plan y del progreso en vivo. El motor dice qué desenlace tuvo cada lote ya tratado
 * (`outcomes`: sellado, omitido o fallido) y qué fase está anunciando, así que nada se deduce por orden.
 */
export function deriveRun(progress: Progress | null, plan: Plan | null, paused: boolean, docs?: DocInfo[]): RunModel {
  const planLots = plan?.lots ?? [];
  const phase = progress?.phase ?? null;
  const stage = stageOf(phase);
  const curN = stage === "merge" ? (progress?.lot ?? 0) : 0;
  const merging = phase !== null && MERGING.has(phase);
  const sealing = phase === "seal" && (progress?.outcomes ?? []).some((o) => o.n === curN && o.status === "sealed" && (o.part ?? 1) === lastPartOf(progress, curN));
  let docsBefore = 0;
  let pagesBefore = 0;
  const { lots, extraFrom } = buildRows({ planLots, docs, progress, curN, merging, paused, phase });
  for (const l of planLots) {
    if (curN > 0 && l.n < curN) {
      docsBefore += l.docs.length;
      pagesBefore += l.pages;
    }
  }
  const current = curN > 0 ? (liveRow(lots, curN) ?? lastRowOf(lots, curN) ?? null) : null;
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
    extraFrom,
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
    pace: runPace(progress?.lot ?? 1, progress?.lotsTotal ?? planLots.length),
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
  if (!progress) return i18next.t("labels.stage.preparing");
  if (progress.phase === "recut") return i18next.t("run.recutting", { n: progress.lot });
  if (progress.phase === "encrypt") return i18next.t("run.encrypting", { n: progress.lot });
  if (progress.phase === "verify") return i18next.t("run.verifying", { n: progress.lot });
  switch (model.stage) {
    case "analyze":
      if (progress.doc) return i18next.t("labels.stage.verifyingDoc", { name: progress.doc.name, index: progress.doc.index, total: progress.doc.total });
      return progress.pdfsDone > 0 ? i18next.t("labels.stage.verifyingProgress", { done: progress.pdfsDone, total: model.totalDocs }) : i18next.t("labels.stage.verifying");
    case "group":
      return progress.lotName ? i18next.t("labels.stage.groupingLot", { name: progress.lotName }) : i18next.t("labels.stage.grouping", { count: model.lots.length });
    case "save":
      return progress.phase === "originals" ? i18next.t("labels.stage.savingOriginals") : progress.phase === "reports" ? i18next.t("labels.stage.savingReports") : i18next.t("labels.stage.saving");
    default:
      if (progress.doc && model.current?.status === "active") {
        return i18next.t("labels.stage.mergingDoc", { lot: progress.lot, total: progress.lotsTotal, name: progress.doc.name, index: progress.doc.index, docs: progress.doc.total });
      }
      return i18next.t("labels.stage.lotOf", { lot: progress.lot, total: progress.lotsTotal });
  }
}
