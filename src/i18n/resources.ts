import es from "../locales/es.json";

/** Idiomas de la interfaz. Añadir uno = su catálogo en `src/locales/` y una entrada aquí (lista completa: docs/i18n-anadir-un-idioma.md). */
export const LOCALES = [
  { code: "es", endonym: "Español" },
  { code: "en", endonym: "English" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];
export const DEFAULT_LOCALE: Locale = "es";
export const LOCALE_CODES: readonly Locale[] = LOCALES.map((l) => l.code);

/** Preferencia guardada: seguir al sistema o fijar un idioma. */
export type LanguagePref = "system" | Locale;
export const LANGUAGE_PREFS: readonly LanguagePref[] = ["system", ...LOCALE_CODES];

/**
 * Catálogos que van en el paquete principal: solo el del idioma por defecto. Los demás idiomas (`en`…) se descargan bajo
 * demanda (`catalogs.ts`); la ayuda de todos, también (`docs.ts`). El respaldo de un idioma parcial es `en` y luego `es`.
 */
export const resources = {
  es: { translation: es },
} as const;

export type Catalog = typeof es;
