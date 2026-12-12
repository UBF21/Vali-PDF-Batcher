import i18next from "i18next";
import { currentLocale } from "./i18n";
import { csvSeparatorFor, formatBytesFor, formatDateFor, formatIntFor } from "./i18n/format";
import type { Locale } from "./i18n/resources";

/**
 * Excel evalúa como fórmula una celda que empieza por = + - @ (o tab/CR), aunque vaya entre comillas.
 * Los nombres de archivo y los mensajes del motor vienen de fuera, así que se les antepone `'`.
 */
const neutralize = (c: string): string => (/^[=+\-@\t\r]/.test(c) ? `'${c}` : c);

/**
 * CSV con el dialecto del idioma: `es` usa `;` (el que espera Excel en configuración regional en español; es lo de siempre)
 * y `en` usa `,`. Sin segundo argumento, español.
 */
export const toCsv = (rows: string[][], locale: Locale = "es"): string => {
  const sep = csvSeparatorFor(locale);
  return rows.map((r) => r.map((c) => `"${neutralize(c).replace(/"/g, '""')}"`).join(sep)).join("\r\n");
};

/** Peso legible en el idioma activo (`12,3 MB` en español, `12.3 MB` en inglés). */
export const formatBytes = (n: number): string => formatBytesFor(currentLocale(), n);

/** Páginas con su unidad en el idioma activo (`12 págs`, `12 pages`). */
export function formatPages(n: number): string {
  return i18next.t("units.pages", { count: n, num: formatIntFor(currentLocale(), n) });
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Fecha y hora locales en el idioma activo a partir de segundos Unix; «—» si no se conoce (0). */
export const formatDate = (seconds: number): string => formatDateFor(currentLocale(), seconds);

/** «595 × 842 pt (A4)»: tamaño de página en puntos con su formato si se reconoció. */
export function formatPageSize(widthPt: number | null, heightPt: number | null, format: string | null): string {
  if (widthPt == null || heightPt == null) return "—";
  const size = `${Math.round(widthPt)} × ${Math.round(heightPt)} pt`;
  return format ? `${size} (${format})` : size;
}
