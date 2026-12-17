import type { RunLotView } from "./runModel";

/** Clave estable de una fila de la lista de lotes (un lote del plan o una parte extra de un re-corte). */
export const lotKey = (l: RunLotView): string => `${l.n}-${l.part ?? 1}`;

const rank = (l: RunLotView): number => (l.status === "active" || l.status === "paused" ? 0 : l.doneAt !== undefined ? 1 : 2);

/**
 * Orden de la lista «Salida» como lista de actividad (referencia 02, panel lateral): arriba el lote en curso, después los ya
 * terminados del más reciente al más antiguo (según el orden real de desenlaces del motor) y al final los pendientes en el orden
 * del plan. Al sellarse un lote, el siguiente sube y los demás bajan un puesto: ese reordenado es el que anima `useFlip`.
 */
export function activityOrder(lots: RunLotView[]): RunLotView[] {
  return lots
    .map((l, i) => ({ l, i }))
    .sort((a, b) => rank(a.l) - rank(b.l) || (rank(a.l) === 1 ? (b.l.doneAt ?? 0) - (a.l.doneAt ?? 0) : a.i - b.i))
    .map(({ l }) => l);
}
