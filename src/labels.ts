import type { DocStatus } from "./types";

/** "1 lote" / "3 lotes". */
export const lotsLabel = (n: number): string => `${n} ${n === 1 ? "lote" : "lotes"}`;
export const pendingLabel = (n: number): string => `${n} ${n === 1 ? "pendiente" : "pendientes"}`;

/** Etiqueta del botón de inicio; neutra si no hay lotes. */
export const startLabel = (n: number): string => (n > 0 ? `Unir ${lotsLabel(n)}` : "Unir");

export const selectedLabel = (n: number): string => `${n} ${n === 1 ? "seleccionado" : "seleccionados"}`;

const LEFT_OUT: Record<DocStatus, string> = {
  ok: "Pendiente",
  needsPassword: "Protegido",
  wrongPassword: "Protegido",
  corrupt: "Dañado",
  unreadable: "No se pudo abrir",
  zeroPages: "Sin páginas",
};
/** Motivo por el que un pendiente quedó fuera de la unión. */
export const leftOutReason = (s: DocStatus): string => LEFT_OUT[s];
