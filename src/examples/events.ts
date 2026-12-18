// Estado de la reproducción: aplica los eventos 0..n del plan y devuelve lo que la escena necesita (dónde está cada documento, qué
// lotes están abiertos/sellados, cuáles se adelantaron y cuál fue el último evento) más el resumen final. Puro, sin React.
import type { PlanEvent } from "./planModel";

/** Un megabyte de la aplicación (1 MB = 1 048 576 bytes). */
export const MIB = 1_048_576;

export type LabUnit = "pages" | "mb";
export type LotStatus = "open" | "sealed" | "excess";

export interface LotView {
  /** Número de lote (desde 1). */
  n: number;
  /** Documentos colocados, en orden de llegada. */
  docs: number[];
  /** Lo que lleva, en la unidad del laboratorio. */
  acc: number;
  status: LotStatus;
}

export interface ReplayState {
  step: number;
  total: number;
  /** documento -> lote en el que está; los que faltan siguen en la cola. */
  placed: Record<number, number>;
  lots: LotView[];
  /** documento -> posición desde la que se adelantó. */
  jumped: Record<number, number>;
  last: PlanEvent | null;
  /** El documento que acaba de «no caber» (para la sacudida); `null` si el último evento no fue `nofit`. */
  nofitDoc: number | null;
}

export interface Summary {
  lots: number;
  total: number;
  fill: number;
  /** Lo que lleva el último lote. */
  lastLot: number;
  /** `relleno sin adelantar -> con adelantar`; `null` si no aplica. */
  improvement: { from: number; to: number } | null;
}

/** Lo que lleva el lote tras el evento, en la unidad del laboratorio (páginas o MB). */
export const eventAcc = (e: PlanEvent, unit: LabUnit): number => (unit === "pages" ? e.acc : e.bytes / MIB);

function lotOf(lots: LotView[], n: number): LotView {
  let l = lots[n - 1];
  if (!l) {
    l = { n, docs: [], acc: 0, status: "open" };
    lots[n - 1] = l;
  }
  return l;
}

function apply(s: ReplayState, e: PlanEvent, unit: LabUnit): void {
  const lot = lotOf(s.lots, e.lot);
  lot.acc = eventAcc(e, unit);
  if (e.t === "place") {
    lot.docs.push(e.doc);
    s.placed[e.doc] = e.lot;
    if (e.jump) s.jumped[e.doc] = e.jump;
  } else {
    lot.status = e.why === "big" ? "excess" : "sealed";
  }
}

/** El estado tras aplicar los primeros `step` eventos (0 = nada colocado). `step` se acota a 0..eventos. */
export function replayTo(events: PlanEvent[], step: number, unit: LabUnit): ReplayState {
  const n = Math.max(0, Math.min(step, events.length));
  const s: ReplayState = { step: n, total: events.length, placed: {}, lots: [], jumped: {}, last: null, nofitDoc: null };
  for (const e of events.slice(0, n)) apply(s, e, unit);
  s.last = n > 0 ? events[n - 1]! : null;
  s.nofitDoc = s.last?.t === "seal" && s.last.why === "nofit" && s.last.doc !== undefined ? s.last.doc : null;
  return s;
}

/** Lo que lleva cada lote al final, en orden (el último acumulado de cada lote). */
export function finalLots(events: PlanEvent[], unit: LabUnit): number[] {
  return replayTo(events, events.length, unit).lots.map((l) => l.acc);
}

/** Resumen del resultado final: lotes, total, relleno (total / (lotes × tope)) y, si hay, la mejora de «Adelantar». */
export function summarize(events: PlanEvent[], unit: LabUnit, cap: number, fillBefore: number | null = null): Summary {
  const accs = finalLots(events, unit);
  const total = accs.reduce((a, v) => a + v, 0);
  const fill = accs.length > 0 ? total / (accs.length * cap) : 0;
  const improvement = fillBefore === null ? null : { from: fillBefore, to: fill };
  return { lots: accs.length, total, fill, lastLot: accs.at(-1) ?? 0, improvement };
}
