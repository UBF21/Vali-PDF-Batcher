import { DEFAULT_LOCALE, LANGUAGE_PREFS, LOCALE_CODES, type LanguagePref, type Locale } from "./resources";

/** Código base de una etiqueta de idioma: `es-MX` → `es`, `en_GB` → `en`. */
const baseOf = (tag: string): string => tag.trim().split(/[-_]/)[0]?.toLowerCase() ?? "";

/**
 * El primer idioma de la lista (en el orden de preferencia de la persona) cuyo código base esté soportado; si ninguno,
 * español, el idioma por defecto del producto.
 */
export function detectLocale(languages: readonly string[] | undefined | null): Locale {
  for (const tag of languages ?? []) {
    const base = baseOf(tag);
    const found = LOCALE_CODES.find((c) => c === base);
    if (found) return found;
  }
  return DEFAULT_LOCALE;
}

/** Valor guardado → preferencia válida; cualquier otra cosa vuelve a «Automático». */
export const asLanguagePref = (v: unknown): LanguagePref => (LANGUAGE_PREFS.includes(v as LanguagePref) ? (v as LanguagePref) : "system");

/** Idioma que se usa de verdad: el fijado, o el de Windows/navegador si la preferencia es «Automático». */
export function effectiveLocale(pref: unknown, languages: readonly string[] | undefined | null = typeof navigator === "undefined" ? [] : navigator.languages): Locale {
  const p = asLanguagePref(pref);
  return p === "system" ? detectLocale(languages) : p;
}
