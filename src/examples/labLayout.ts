// Geometría del escenario del laboratorio (spec §4.3, §4.4 y §5.5): dónde está cada tarjeta (cola o lote) y cuánto mide el contenido.
// La tarjeta es la MISMA al volar de la cola al lote, así que todo se resuelve aquí como rectángulos y la vista solo los aplica. Puro.
import type { LabUnit, ReplayState } from "./events";
import type { LabDoc } from "./scenarios";

export const LOT_W = 160;
export const LOT_GAP = 10;
export const STAGE_PAD = 20;
export const LOT_TOP = 134;
export const TRACK_TOP = 62;
export const TRACK_H = 216;
/** Alto del lote: cabecera 62 + carril 216 + pie 54. */
export const LOT_H = TRACK_TOP + TRACK_H + 54;
export const QUEUE_TOP = 32;
export const QUEUE_W = 104;
export const QUEUE_H = 58;
export const QUEUE_STEP = 108;
/** Lotes visibles sin desplazar: a partir de aquí el escenario hace scroll horizontal. */
export const VISIBLE_LOTS = 5;
export const MIN_CARD_H = 34;
/** Por debajo de esta altura la tarjeta es compacta (una línea, sin hoja). */
export const COMPACT_BELOW = 46;
const CARD_GAP = 3;
const SHRUNK_MIN_H = 22;
const LOT_INSET = 8;

export interface CardRect {
  x: number;
  y: number;
  w: number;
  h: number;
  inLot: boolean;
}

/** Izquierda del lote `n` (desde 1). */
export const lotX = (n: number): number => STAGE_PAD + (n - 1) * (LOT_W + LOT_GAP);

/** `clamp(34, valor / tope × 216 − 3, 216)`. */
export function cardHeight(v: number, cap: number): number {
  return Math.round(Math.min(TRACK_H, Math.max(MIN_CARD_H, (v / cap) * TRACK_H - CARD_GAP)));
}

/** Alturas de las tarjetas de un lote; si no caben en el carril (muchas tarjetas pequeñas) se reducen por igual. */
export function stackHeights(values: number[], cap: number): number[] {
  const hs = values.map((v) => cardHeight(v, cap));
  const total = hs.reduce((a, h) => a + h + CARD_GAP, 0);
  if (total <= TRACK_H) return hs;
  const f = TRACK_H / total;
  return hs.map((h) => Math.max(SHRUNK_MIN_H, Math.floor((h + CARD_GAP) * f) - CARD_GAP));
}

/** Rectángulos de los documentos de un lote, apilados desde arriba del carril. */
function lotRects(n: number, values: number[], cap: number): CardRect[] {
  let y = LOT_TOP + TRACK_TOP;
  return stackHeights(values, cap).map((h) => {
    const r = { x: lotX(n) + LOT_INSET, y, w: LOT_W - LOT_INSET * 2, h, inLot: true };
    y += h + CARD_GAP;
    return r;
  });
}

/** Rectángulo de cada documento (por índice): en la cola, en el orden de la lista, o apilado en su lote. */
export function layoutCards(docs: LabDoc[], replay: ReplayState, cap: number): CardRect[] {
  const rects: CardRect[] = [];
  let q = 0;
  docs.forEach((_, i) => {
    if (replay.placed[i] !== undefined) return;
    rects[i] = { x: STAGE_PAD + q * QUEUE_STEP, y: QUEUE_TOP, w: QUEUE_W, h: QUEUE_H, inLot: false };
    q += 1;
  });
  for (const lot of replay.lots) {
    lotRects(lot.n, lot.docs.map((d) => docs[d]?.v ?? 0), cap).forEach((r, k) => (rects[lot.docs[k]!] = r));
  }
  return rects;
}

/** Ancho del contenido: lo que pidan los lotes (todos, para que el scroll no salte) o la cola, nunca menos que el escenario. */
export function contentWidth(lots: number, docs: number): number {
  const lotsW = lotX(lots + 1) - LOT_GAP + STAGE_PAD;
  const queueW = STAGE_PAD * 2 + (docs - 1) * QUEUE_STEP + QUEUE_W;
  return Math.max(lotsW, queueW);
}

/** Número en la configuración regional: páginas enteras y MB con un decimal (como el boceto). */
export function formatLabNumber(locale: string, v: number, unit: LabUnit): string {
  const digits = unit === "mb" ? 1 : 0;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}
