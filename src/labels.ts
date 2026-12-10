/** "1 lote" / "3 lotes". */
export const lotsLabel = (n: number): string => `${n} ${n === 1 ? "lote" : "lotes"}`;
export const pendingLabel = (n: number): string => `${n} ${n === 1 ? "pendiente" : "pendientes"}`;

/** Etiqueta del botón de inicio; neutra si no hay lotes. */
export const startLabel = (n: number): string => (n > 0 ? `Unir ${lotsLabel(n)}` : "Unir");
