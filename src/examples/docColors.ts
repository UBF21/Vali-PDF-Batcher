/**
 * Paleta de documentos del laboratorio de ejemplos (spec §4.3).
 * El texto de la tarjeta es blanco: cada color debe dar >= 4,5:1 contra blanco en ambos temas.
 * Ajustes respecto a la tabla del spec: oscuro 2 `#0a8a5c` -> `#098558` y oscuro 8 `#12858f` -> `#118089`
 * (daban 4,37:1 y 4,40:1).
 */

export const DOC_COLOR_COUNT = 8;
export const MIN_CONTRAST = 4.5;

export const DOC_PALETTE_LIGHT: readonly string[] = [
  '#2f3b52',
  '#05714a',
  '#9a4a07',
  '#566174',
  '#c8283c',
  '#3d5a80',
  '#6b4a7a',
  '#0f6b73',
];

export const DOC_PALETTE_DARK: readonly string[] = [
  '#3b4a66',
  '#098558',
  '#b4600f',
  '#6b778c',
  '#d12f46',
  '#4a6d9e',
  '#855c96',
  '#118089',
];

/** Referencia CSS al color del documento de origen `srcIndex` (módulo 8, 1..8). */
export function docColor(srcIndex: number): string {
  const n = ((Math.trunc(srcIndex) % DOC_COLOR_COUNT) + DOC_COLOR_COUNT) % DOC_COLOR_COUNT;
  return `var(--lab-doc-${n + 1})`;
}

function channelToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Luminancia relativa WCAG de un color `#rrggbb`. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channelToLinear(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Ratio de contraste WCAG entre dos colores `#rrggbb`. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Ratio de contraste del color contra texto blanco. */
export function contrastWithWhite(hex: string): number {
  return contrastRatio(hex, '#ffffff');
}

function declarations(palette: readonly string[]): string {
  return palette.map((hex, i) => `  --lab-doc-${i + 1}: ${hex};`).join('\n');
}

/** Bloque CSS listo para pegar en `src/index.css` (claro en `:root`, oscuro en `.dark`). */
export const DOC_COLORS_CSS = `:root {\n${declarations(DOC_PALETTE_LIGHT)}\n}\n\n.dark {\n${declarations(DOC_PALETTE_DARK)}\n}\n`;
