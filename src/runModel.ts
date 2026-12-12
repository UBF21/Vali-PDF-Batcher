import type { DocInfo, Plan, Progress } from "./types";

export type RunLotStatus = "pending" | "active" | "paused" | "sealed" | "failed";

export interface RunLotView {
  n: number;
  pages: number;
  docs: number;
  bytes: number;
  status: RunLotStatus;
  /** Páginas de cada documento del lote, en orden (vacío si no se conocen). */
  docPages?: number[];
}

export interface RunModel {
  lots: RunLotView[];
  /** Lote en curso (null si aún no hay progreso o ya no queda ninguno). */
  current: RunLotView | null;
  /** Documentos y páginas ya unidos dentro del lote en curso. */
  docsInLot: number;
  pagesInLot: number;
  /** Documentos ya unidos en toda la ejecución (índice global del último = docsDone - 1). */
  docsDone: number;
  /** Documentos que no entraron en ningún lote y requieren atención (protegidos, dañados…). */
  pending: number;
  totalDocs: number;
  totalPages: number;
  sealed: number;
  failed: number;
  /** El lote en curso acaba de sellarse (fase «seal»). */
  sealing: boolean;
}

/**
 * Deriva el estado de cada lote a partir del plan y del progreso en vivo. El progreso solo trae contadores
 * (lote actual, sellados, PDFs y páginas hechas), así que el reparto es por orden: los primeros `lotsSealed`
 * lotes están sellados y los que quedaron atrás sin sellar se cuentan como fallidos.
 */
export function deriveRun(progress: Progress | null, plan: Plan | null, paused: boolean, docs?: DocInfo[]): RunModel {
  const planLots = plan?.lots ?? [];
  const sealedCount = progress?.lotsSealed ?? 0;
  const sealing = progress?.phase === "seal";
  const curN = progress?.lot ?? 0;
  const behind = progress ? (sealing ? curN : curN - 1) : 0;
  const failed = Math.max(0, behind - sealedCount);
  let docsBefore = 0;
  let pagesBefore = 0;
  let docsInLot = 0;
  let pagesInLot = 0;
  const lots = planLots.map((l, i): RunLotView => {
    const n = l.n;
    let status: RunLotStatus = "pending";
    if (progress) {
      if (i < sealedCount) status = "sealed";
      else if (i < behind) status = "failed";
      else if (n === curN && !sealing) status = paused ? "paused" : "active";
    }
    if (progress && n < curN) {
      docsBefore += l.docs.length;
      pagesBefore += l.pages;
    }
    const docPages = docs ? l.docs.map((d) => docs[d]?.pages ?? 0) : undefined;
    return { n, pages: l.pages, docs: l.docs.length, bytes: l.estBytes, status, docPages };
  });
  const current = progress ? (lots.find((l) => l.n === curN) ?? null) : null;
  if (current && progress) {
    docsInLot = Math.max(0, Math.min(current.docs, progress.pdfsDone - docsBefore));
    pagesInLot = Math.max(0, Math.min(current.pages, progress.pagesDone - pagesBefore));
    if (sealing) {
      docsInLot = current.docs;
      pagesInLot = current.pages;
    }
  }
  const totalDocs = lots.reduce((a, l) => a + l.docs, 0);
  return {
    lots,
    current,
    docsDone: Math.max(0, Math.min(totalDocs, progress?.pdfsDone ?? 0)),
    pending: plan?.pending.length ?? 0,
    docsInLot,
    pagesInLot,
    totalDocs,
    totalPages: lots.reduce((a, l) => a + l.pages, 0),
    sealed: sealedCount,
    failed,
    sealing,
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

/** Fase de la unión para el indicador de pasos: 0 Analizar, 1 Agrupar, 2 Unir, 3 Guardar. Analizar y Agrupar ya pasaron al empezar. */
export function phaseOf(model: RunModel): 2 | 3 {
  return model.lots.length > 0 && model.sealed + model.failed >= model.lots.length ? 3 : 2;
}
