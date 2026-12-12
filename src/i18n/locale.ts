import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from "./resources";

/** Cualquier etiqueta de idioma → uno de los soportados (`en-GB` → `en`; lo desconocido → español). */
export function asLocaleCode(v: string | undefined | null): Locale {
  const base = (v ?? "").split(/[-_]/)[0]?.toLowerCase();
  return LOCALE_CODES.find((c) => c === base) ?? DEFAULT_LOCALE;
}
