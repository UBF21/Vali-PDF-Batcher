/** Reparto del muro de documentos de la escena «uniendo»: tamaño de recuadro y columnas según el espacio y la cantidad. */

export interface WallColumn {
  /** Sub-columnas de recuadros dentro de la columna del lote (más de una cuando un lote tiene demasiados documentos). */
  subs: number;
  /** Filas de recuadros (las del sub-bloque más alto). */
  rows: number;
  /** Ancho de la columna en píxeles. */
  width: number;
}

export interface WallLayout {
  /** Ancho y alto de un recuadro de documento. */
  tileW: number;
  tileH: number;
  gap: number;
  colGap: number;
  /** Si caben los números de lote sobre cada columna. */
  numbered: boolean;
  columns: WallColumn[];
  /** Ancho y alto del bloque completo (sin cabeceras). */
  blockW: number;
  blockH: number;
}

/** Proporción ancho/alto del recuadro: casi una hoja apaisada, como el muro de la referencia. */
export const TILE_RATIO = 1.2;
export const MAX_TILE_H = 72;
export const MIN_TILE_H = 1;
const GAP = 3;
const HEADER = 24;
/** Separación mínima entre números de lote para que no se solapen. */
const MIN_PITCH = 18;
/** Referencia para cuando aún no se midió el contenedor (primer pintado, pruebas). */
const UNMEASURED: [number, number] = [640, 260];

const gapOf = (t: number) => (t < 3 ? 0 : t < 6 ? 1 : GAP);
const tileWOf = (t: number) => Math.max(1, Math.round(t * TILE_RATIO));

function fit(docs: number[], width: number, height: number, colGap: number): { t: number; columns: WallColumn[] } {
  const top = Math.min(MAX_TILE_H, Math.max(MIN_TILE_H, Math.floor(height)));
  const build = (t: number) => {
    const w = tileWOf(t);
    const gap = gapOf(t);
    let total = (docs.length - 1) * colGap;
    const columns: WallColumn[] = docs.map((d) => {
      const subs = Math.max(1, Math.ceil((d * (t + gap)) / (height + gap)));
      const colW = subs * (w + gap) - gap;
      total += colW;
      return { subs, rows: Math.max(1, Math.ceil(d / subs)), width: colW };
    });
    return { t, columns, total };
  };
  for (let t = top; t > MIN_TILE_H; t--) {
    const r = build(t);
    if (r.total <= width) return r;
  }
  return build(MIN_TILE_H);
}

/**
 * Elige el recuadro más grande con el que caben todos los lotes en el espacio dado, partiendo en varias sub-columnas
 * los lotes con muchos documentos. Pocos lotes → recuadros grandes y centrados; cientos → recuadros mínimos.
 */
export function wallLayout(docs: number[], width: number, height: number): WallLayout {
  const [w0, h0] = width > 0 && height > 0 ? [width, height] : UNMEASURED;
  const n = Math.max(1, docs.length);
  const colGap = n > 200 ? 0 : n > 40 ? 1 : n > 16 ? 3 : 8;
  const sizes = docs.length ? docs : [1];
  const run = (numbered: boolean) => fit(sizes, w0, Math.max(MIN_TILE_H * 2, h0 - (numbered ? HEADER : 0)), colGap);
  let numbered = docs.length <= 40;
  let r = run(numbered);
  const pitch = (cols: WallColumn[]) => (cols.reduce((a, c) => a + c.width, 0) + (n - 1) * colGap) / n;
  if (numbered && pitch(r.columns) < MIN_PITCH) {
    numbered = false;
    r = run(false);
  }
  const gap = gapOf(r.t);
  const blockW = r.columns.reduce((a, c) => a + c.width, 0) + (n - 1) * colGap;
  const blockH = Math.max(...r.columns.map((c) => c.rows * (r.t + gap) - gap));
  return { tileW: tileWOf(r.t), tileH: r.t, gap, colGap, numbered, columns: r.columns, blockW, blockH };
}
