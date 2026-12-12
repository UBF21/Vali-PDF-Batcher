// Navegación por teclado de la rejilla en dos dimensiones (funciones puras): dado el lugar de una tarjeta y una tecla, a qué
// tarjeta pasa el foco. Los lotes nunca comparten fila (un encabezado los separa), así que «una fila más abajo» respeta eso.

/** Teclas que la rejilla resuelve ella misma (las demás —Espacio, Intro, Supr, Alt+flechas— las atiende `onRowKeyDown`). */
export const GRID_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End", "PageUp", "PageDown"]);

/** La rejilla: cuántas tarjetas tiene cada lote (en orden), cuántas columnas y cuántas filas caben a la vista. */
export interface GridLayout {
  sizes: number[];
  cols: number;
  pageRows?: number;
}

/** Dónde está una tarjeta: su lote y su posición dentro de él. */
export interface CardPos {
  section: number;
  index: number;
}

const sizeOf = (g: GridLayout, section: number): number => g.sizes[section] ?? 0;
const startOf = (g: GridLayout, section: number): number => g.sizes.slice(0, section).reduce((a, b) => a + b, 0);
const totalOf = (g: GridLayout): number => g.sizes.reduce((a, b) => a + b, 0);

/** Posición plana (entre todas las tarjetas) de una tarjeta. */
export const flatIndexOf = (g: GridLayout, p: CardPos): number => startOf(g, p.section) + p.index;

/** Inversa de `flatIndexOf`. */
export function posOfFlat(g: GridLayout, flat: number): CardPos {
  let left = flat;
  for (let section = 0; section < g.sizes.length; section++) {
    const n = sizeOf(g, section);
    if (left < n) return { section, index: left };
    left -= n;
  }
  return { section: Math.max(0, g.sizes.length - 1), index: 0 };
}

/** Primer lote con tarjetas a partir de `section` yendo hacia `dir`, o -1. */
function neighbourSection(g: GridLayout, section: number, dir: 1 | -1): number {
  let s = section + dir;
  while (s >= 0 && s < g.sizes.length && sizeOf(g, s) === 0) s += dir;
  return s < 0 || s >= g.sizes.length ? -1 : s;
}

/** Una fila más abajo (+1) o arriba (-1), en la misma columna; cruza al lote vecino. `null` si no hay más. */
function stepRow(g: GridLayout, from: CardPos, dir: 1 | -1): number | null {
  const len = sizeOf(g, from.section);
  const col = from.index % g.cols;
  const row = Math.floor(from.index / g.cols);
  const rows = Math.ceil(len / g.cols);
  const base = startOf(g, from.section);
  if (dir === 1 && row < rows - 1) return base + Math.min((row + 1) * g.cols + col, len - 1);
  if (dir === -1 && row > 0) return base + (row - 1) * g.cols + col;
  const s = neighbourSection(g, from.section, dir);
  if (s < 0) return null;
  const n = sizeOf(g, s);
  const row0 = dir === 1 ? 0 : (Math.ceil(n / g.cols) - 1) * g.cols;
  return startOf(g, s) + Math.min(row0 + col, n - 1);
}

/** Repite el paso de fila `rows` veces (o hasta donde haya). */
function pageStep(g: GridLayout, from: CardPos, dir: 1 | -1): number | null {
  const rows = Math.max(1, (g.pageRows ?? 3) - 1);
  let at = from;
  let moved: number | null = null;
  for (let i = 0; i < rows; i++) {
    const n = stepRow(g, at, dir);
    if (n === null) break;
    moved = n;
    at = posOfFlat(g, n);
  }
  return moved;
}

const KEYS: Record<string, (g: GridLayout, from: CardPos, here: number) => number | null> = {
  ArrowRight: (g, _f, here) => (here + 1 < totalOf(g) ? here + 1 : null),
  ArrowLeft: (_g, _f, here) => (here > 0 ? here - 1 : null),
  Home: (_g, _f, here) => (here === 0 ? null : 0),
  End: (g, _f, here) => (here === totalOf(g) - 1 ? null : totalOf(g) - 1),
  ArrowDown: (g, from) => stepRow(g, from, 1),
  ArrowUp: (g, from) => stepRow(g, from, -1),
  PageDown: (g, from) => pageStep(g, from, 1),
  PageUp: (g, from) => pageStep(g, from, -1),
};

/** A qué tarjeta (posición plana) pasa el foco al pulsar `key` en `from`, o `null` si no se mueve. */
export function nextFocusIndex(key: string, from: CardPos, g: GridLayout): number | null {
  return KEYS[key]?.(g, from, flatIndexOf(g, from)) ?? null;
}
