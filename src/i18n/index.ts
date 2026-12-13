import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { detectLocale, effectiveLocale } from "./detect";
import { ensureCatalog } from "./catalogs";
import { formatBytesFor } from "./format";
import { DEFAULT_LOCALE, LOCALE_CODES, resources, type LanguagePref, type Locale } from "./resources";

export { ensureCatalog, catalogLoaded } from "./catalogs";
export { detectLocale, effectiveLocale, asLanguagePref } from "./detect";
export { DEFAULT_LOCALE, LANGUAGE_PREFS, LOCALES, LOCALE_CODES, type LanguagePref, type Locale } from "./resources";

const asLocale = (v: string | undefined): Locale => LOCALE_CODES.find((c) => c === v) ?? DEFAULT_LOCALE;

/** El idioma activo de la interfaz (siempre uno soportado). */
export const currentLocale = (): Locale => asLocale(i18next.language);

/**
 * Inicia i18next de forma SÍNCRONA con el catálogo `es` del paquete. Para otro idioma, el arranque (`main.tsx`) descarga antes su catálogo con `ensureCatalog`: así el primer pintado ya sale en el idioma final.
 * Se puede llamar más de una vez; solo cambia el idioma si ya estaba iniciado.
 */
export function initI18n(locale: Locale = detectLocale(typeof navigator === "undefined" ? [] : navigator.languages)): typeof i18next {
  if (i18next.isInitialized) {
    void i18next.changeLanguage(locale);
    syncDocument(locale);
    return i18next;
  }
  void i18next.use(initReactI18next).init({
    // Copia: i18next fusiona después (ayuda, otros idiomas) dentro de lo que se le da; el módulo JSON importado no debe mutar.
    resources: structuredClone(resources),
    lng: locale,
    fallbackLng: ["en", DEFAULT_LOCALE],
    supportedLngs: [...LOCALE_CODES],
    interpolation: { escapeValue: false },
    returnNull: false,
    initAsync: false,
    react: { useSuspense: false },
  });
  // «{{real, bytes}}» en los catálogos: el mismo formato de pesos que el resto de la interfaz y que el motor.
  i18next.services.formatter?.add("bytes", (value, lng) => formatBytesFor(asLocale(lng), Number(value)));
  syncDocument(locale);
  return i18next;
}

function syncDocument(locale: Locale): void {
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** Cambia el idioma en caliente (sin remontar nada): los componentes que usan `useTranslation` se repintan solos. */
export function changeLanguage(locale: Locale): void {
  if (!i18next.isInitialized) {
    initI18n(locale);
    return;
  }
  if (currentLocale() !== locale) void i18next.changeLanguage(locale);
  syncDocument(locale);
}

/**
 * Aplica una preferencia guardada (`system` = el idioma de Windows) y devuelve el idioma resultante. Si el catálogo de ese
 * idioma aún no está en memoria (solo `es` viene en el paquete) lo descarga antes de cambiar: nunca se pinta con claves a medias.
 */
export function applyLanguagePref(pref: LanguagePref | unknown): Promise<Locale> {
  const locale = effectiveLocale(pref);
  return ensureCatalog(locale).then(() => {
    changeLanguage(locale);
    return locale;
  });
}

export default i18next;
