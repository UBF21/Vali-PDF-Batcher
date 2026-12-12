import type { Locale } from "./resources";

const UNITS = ["B", "KB", "MB", "GB"];

/** «12,3 MB» (es) / «12.3 MB» (en): una cifra decimal, `B/KB/MB/GB`. En español es idéntico a lo que siempre se mostró. */
export function formatBytesFor(locale: Locale, n: number): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  const text = i === 0 ? String(Math.round(v)) : v.toFixed(1).replace(".", locale === "es" ? "," : ".");
  return `${text} ${UNITS[i]}`;
}

/**
 * Entero con separador de miles. En español se conserva el espacio duro de siempre (`1 234`, U+00A0): `Intl` agruparía solo desde 5 cifras
 * y con punto, y cambiaría textos que ya existen. En inglés, `Intl` (`1,234`).
 */
export function formatIntFor(locale: Locale, n: number): string {
  if (locale === "es") return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return new Intl.NumberFormat(locale).format(n);
}

/** Fecha y hora locales a partir de segundos Unix; «—» si no se conoce (0). */
export function formatDateFor(locale: Locale, seconds: number): string {
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Fecha y hora locales a partir de milisegundos. */
export const formatWhenFor = (locale: Locale, ms: number): string => new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

/** Separador del CSV según el idioma (`es`: `;` con coma decimal, el de Excel en español; `en`: `,`). */
export const csvSeparatorFor = (locale: Locale): string => (locale === "es" ? ";" : ",");

/** Separador decimal del idioma. */
export const decimalFor = (locale: Locale): string => (locale === "es" ? "," : ".");

/** «3», «3 y 3b», «3, 3b y 3c» (con la conjunción del idioma). */
export function joinList(items: readonly string[], and: string): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
}
