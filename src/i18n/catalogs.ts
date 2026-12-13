import i18next from "i18next";
import { DEFAULT_LOCALE, type Locale } from "./resources";

/**
 * Solo el catálogo del idioma por defecto (`es`, fuente de verdad y respaldo final) va en el paquete principal. Los demás
 * (`src/locales/<código>.json`) son fragmentos aparte que se descargan antes de pintar (arranque) o al elegir el idioma.
 * Añadir un idioma = su `<código>.json` (+ `.docs.json`) y una entrada en `LOCALES`: el glob lo encuentra solo.
 */
export type CatalogLoader = () => Promise<Record<string, unknown>>;

const GLOB = import.meta.glob<Record<string, unknown>>(["../locales/*.json", "!../locales/*.docs.json", "!../locales/es.json"], { import: "default" });

const loadersByLocale = (): Record<string, CatalogLoader> =>
  Object.fromEntries(Object.entries(GLOB).map(([file, load]) => [/([^/]+)\.json$/.exec(file)?.[1] ?? file, load as CatalogLoader]));

const loaded = new Set<string>([DEFAULT_LOCALE]);
const pending = new Map<string, Promise<void>>();

/** Registra el catálogo principal de un idioma (lo usan la carga perezosa y las pruebas, que lo precargan). */
export function registerCatalog(locale: string, catalog: Record<string, unknown>): void {
  i18next.addResourceBundle(locale, "translation", catalog, true, true);
  loaded.add(locale);
}

/** ¿Está ya el catálogo principal de ese idioma en memoria? */
export const catalogLoaded = (locale: string): boolean => loaded.has(locale);

/** Descarga el catálogo del idioma si hace falta (idempotente). Un idioma sin archivo se sirve con los de respaldo. */
export function ensureCatalog(locale: Locale | string, loaders: Record<string, CatalogLoader> = loadersByLocale()): Promise<void> {
  if (loaded.has(locale)) return Promise.resolve();
  const inFlight = pending.get(locale);
  if (inFlight) return inFlight;
  const load = loaders[locale];
  const job = (load ? load().then((c) => registerCatalog(locale, c)) : Promise.resolve()).finally(() => pending.delete(locale));
  pending.set(locale, job);
  return job;
}

/** Solo para pruebas: olvida el catálogo cargado de un idioma que no es el del paquete. */
export function forgetCatalogForTests(locale: string): void {
  if (locale === DEFAULT_LOCALE) return;
  i18next.removeResourceBundle(locale, "translation");
  loaded.delete(locale);
  pending.delete(locale);
}
