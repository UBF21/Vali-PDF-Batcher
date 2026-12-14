// Geometría y filas virtuales de la rejilla de miniaturas (funciones puras, sin DOM).
import { docKey } from "../lots";
import type { Header, Item, Section } from "../LotGridSections";

/** Desde cuántas tarjetas la rejilla se virtualiza; por debajo se pinta el DOM de siempre. */
export const GRID_VIRTUALIZE_AFTER = 120;

/** Medidas del CSS `repeat(auto-fill, minmax(168px, 200px))` con `gap-x-4` y el relleno de la caja (16 + 8 a cada lado). */
export const CARD_MIN = 168;
export const CARD_MAX = 200;
export const GAP_X = 16;
export const INSET_X = 48;

/** Cuántas columnas de tarjetas caben en una caja de `width` px de ancho (las mismas que repartiría `auto-fill`). */
export function columnsFor(width: number): number {
  const inner = width - INSET_X;
  return Math.max(1, Math.floor((inner + GAP_X) / (CARD_MIN + GAP_X)));
}

/** Ancho de cada tarjeta con `cols` columnas en una caja de `width` px. */
export function cardWidthFor(width: number, cols: number): number {
  const inner = width - INSET_X;
  return Math.min(CARD_MAX, Math.max(CARD_MIN, (inner - GAP_X * (cols - 1)) / cols));
}

/** Una fila de la rejilla virtual: un encabezado (chip de lote o «Pendientes») o hasta `cols` tarjetas del mismo lote. */
export type VRow =
  | { kind: "header"; header: Header; section: number; ordinal: number }
  | { kind: "cards"; section: number; items: Item[]; firstOrdinal: number; first: number; last: boolean };

/** Aplana las secciones en filas virtuales. `ordinal` es la posición lógica entre encabezados y tarjetas (para `aria-posinset`). */
export function buildVRows(sections: Section[], cols: number): VRow[] {
  const out: VRow[] = [];
  let ordinal = 0;
  sections.forEach((s, si) => {
    out.push({ kind: "header", header: s.header, section: si, ordinal: ordinal++ });
    for (let i = 0; i < s.items.length; i += cols) {
      const items = s.items.slice(i, i + cols);
      out.push({ kind: "cards", section: si, items, firstOrdinal: ordinal, first: i, last: i + cols >= s.items.length });
      ordinal += items.length;
    }
  });
  return out;
}

/** Total de elementos lógicos (encabezados + tarjetas): el `aria-setsize` de todos. */
export const setSizeOf = (sections: Section[]): number => sections.reduce((n, s) => n + 1 + s.items.length, 0);

/** Una tarjeta con su sitio: la sección, su posición en ella y el orden lógico. */
export interface FlatCard {
  path: string;
  section: number;
  index: number;
}

/** Todas las tarjetas en el orden en que se ven. */
export function flatCards(sections: Section[]): FlatCard[] {
  return sections.flatMap((s, section) => s.items.map((it, index) => ({ path: docKey(it.doc), section, index })));
}

/** Índice de la fila virtual que contiene a cada tarjeta. */
export function rowOfPath(rows: VRow[]): Map<string, number> {
  const m = new Map<string, number>();
  rows.forEach((r, i) => {
    if (r.kind === "cards") for (const it of r.items) m.set(docKey(it.doc), i);
  });
  return m;
}

/** Posición lógica (1…N) de cada tarjeta entre encabezados y tarjetas. */
export function ordinalOfPath(sections: Section[]): Map<string, number> {
  const m = new Map<string, number>();
  let n = 0;
  for (const s of sections) {
    n++;
    for (const it of s.items) m.set(docKey(it.doc), ++n);
  }
  return m;
}
