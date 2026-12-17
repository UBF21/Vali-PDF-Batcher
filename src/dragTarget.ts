import type { Row } from "./lots";

// Cálculo puro del arrastre de filas (spec I §3.1): qué documentos se mueven y dónde caen. Todo por posición LÓGICA (unidades),
// nunca por nodos del DOM: con la lista virtualizada solo hay pintadas unas decenas de filas.

/**
 * Unidades movibles: las rutas de los documentos que van en un lote, en el orden en que se ven, una vez cada una. Con el modo dividir
 * varias filas (piezas) comparten ruta: forman UN bloque y se mueven juntas.
 */
export function unitsOf(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) if (r.kind === "doc" && out.at(-1) !== r.doc.path) out.push(r.doc.path);
  return out;
}

/**
 * Nombre que se anuncia (y se pinta en la fila «fantasma») de cada unidad movible. Una pieza del modo dividir se llama
 * `«nombre»_parteN.pdf`, pero lo que se mueve es el documento entero: se usa el nombre del archivo original.
 */
export function unitNames(rows: readonly Row[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    if (r.kind !== "doc" || out.has(r.doc.path)) continue;
    out.set(r.doc.path, r.doc.piece ? (r.doc.path.split(/[\\/]/).pop() ?? r.doc.name) : r.doc.name);
  }
  return out;
}

/** Lo que se mueve al arrastrar `path`: toda la selección si la fila arrastrada está en ella, o solo el documento. En el orden de la lista. */
export function dragSet(path: string, selected: ReadonlySet<string> | undefined, units: readonly string[]): string[] {
  if (!selected || selected.size < 2 || !selected.has(path)) return [path];
  return units.filter((u) => selected.has(u));
}

/** Las unidades que no se mueven, en su orden: el bloque se inserta entre ellas. */
export const remainingOf = (units: readonly string[], moved: readonly string[]): string[] => {
  const out = new Set(moved);
  return units.filter((u) => !out.has(u));
};

/** Posición del bloque entre las unidades restantes a partir del lugar de inserción `u` en las unidades completas (0..n). */
export function positionOf(units: readonly string[], moved: readonly string[], u: number): number {
  const out = new Set(moved);
  return units.slice(0, Math.max(0, u)).filter((x) => !out.has(x)).length;
}

/** Posición actual del bloque (la de su primera unidad) entre las restantes: el punto de partida del arrastre con el teclado. */
export const startPosition = (units: readonly string[], moved: readonly string[]): number => positionOf(units, moved, Math.max(0, units.indexOf(moved[0] ?? "")));

/** Delante de qué unidad se inserta el bloque en la posición `p` (null = al final). */
export const beforeOf = (remaining: readonly string[], p: number): string | null => remaining[p] ?? null;

/** Lugar de inserción (0..n) en las unidades completas que corresponde a «delante de `before`». */
export const insertionOf = (units: readonly string[], before: string | null): number => (before === null ? units.length : Math.max(0, units.indexOf(before)));

/** Posición y alto de una fila respecto de la parte alta de la lista. */
export interface Geom {
  top: number;
  height: number;
}

/**
 * Lugar de inserción (0..n, en unidades) para un puntero a `y` px de la parte alta de la lista: delante de la primera unidad cuyo
 * bloque de filas tiene su mitad por debajo del puntero. Con piezas el bloque son todas sus filas: no se cae a mitad de un documento.
 */
export function insertionAtY(rows: readonly Row[], geom: (index: number) => Geom | null, y: number, units: readonly string[]): number {
  const unit = new Map(units.map((u, i) => [u, i]));
  const span = new Map<number, { top: number; bottom: number }>();
  rows.forEach((r, i) => {
    const g = r.kind === "doc" ? geom(i) : null;
    const at = r.kind === "doc" ? unit.get(r.doc.path) : undefined;
    if (!g || at === undefined) return;
    const prev = span.get(at);
    span.set(at, { top: prev?.top ?? g.top, bottom: g.top + g.height });
  });
  for (let u = 0; u < units.length; u++) {
    const s = span.get(u);
    if (s && y < (s.top + s.bottom) / 2) return u;
  }
  return units.length;
}

const lastDocRow = (rows: readonly Row[]): number => {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]?.kind === "doc") return i;
  return -1;
};

/** Borde superior (px respecto de la lista) donde se dibuja la línea de inserción delante de la unidad `u`: tras la última fila si es el final. */
export function lineTopAt(rows: readonly Row[], geom: (index: number) => Geom | null, units: readonly string[], u: number): number | null {
  const path = units[u];
  const at = path === undefined ? lastDocRow(rows) : rows.findIndex((r) => r.kind === "doc" && r.doc.path === path);
  const g = at >= 0 ? geom(at) : null;
  if (!g) return null;
  return path === undefined ? g.top + g.height : g.top;
}
