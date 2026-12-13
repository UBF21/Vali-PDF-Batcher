import i18next from "i18next";
import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_LOCALE, type Locale } from "./resources";

/**
 * La ayuda (`docs.topic.*`, ~la mitad del texto de la aplicación) NO va en el paquete principal: vive en
 * `src/locales/<idioma>.docs.json` y se descarga la primera vez que se abre la ayuda (un fragmento aparte por idioma).
 * Añadir un idioma = su `<código>.docs.json` junto a su `<código>.json`: el glob lo encuentra solo.
 */
export type DocsLoader = () => Promise<Record<string, unknown>>;

const GLOB = import.meta.glob<Record<string, unknown>>("../locales/*.docs.json", { import: "default" });

const loadersByLocale = (): Record<string, DocsLoader> =>
  Object.fromEntries(Object.entries(GLOB).map(([file, load]) => [/([^/]+)\.docs\.json$/.exec(file)?.[1] ?? file, load as DocsLoader]));

const loaded = new Set<string>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;
const bump = (): void => {
  version += 1;
  listeners.forEach((l) => l());
};

/** Registra el contenido de la ayuda de un idioma (lo usan la carga perezosa y las pruebas, que la precargan). */
export function registerDocsBundle(locale: string, bundle: Record<string, unknown>): void {
  i18next.addResourceBundle(locale, "translation", bundle, true, true);
  loaded.add(locale);
  bump();
}

/** ¿Ya está cargada la ayuda de ese idioma? */
export const docsLoaded = (locale: string): boolean => loaded.has(locale);

/** Descarga la ayuda del idioma (y, si no tiene archivo propio, la de los idiomas de respaldo). Idempotente. */
export function ensureDocs(locale: Locale | string, loaders: Record<string, DocsLoader> = loadersByLocale()): Promise<void> {
  if (loaded.has(locale)) return Promise.resolve();
  const inFlight = pending.get(locale);
  if (inFlight) return inFlight;
  const chain = loaders[locale] ? [locale] : ["en", DEFAULT_LOCALE].filter((l) => loaders[l]);
  const job = Promise.all(chain.map(async (l) => (loaded.has(l) ? undefined : registerDocsBundle(l, await (loaders[l] as DocsLoader)()))))
    .then(() => {
      // Un idioma sin archivo propio se sirve con la ayuda de su respaldo: queda «cargado» (no se reintenta).
      if (!loaded.has(locale)) {
        loaded.add(locale);
        bump();
      }
    })
    .finally(() => pending.delete(locale));
  pending.set(locale, job);
  return job;
}

/** Solo para pruebas: olvida lo cargado y quita la ayuda de i18next. */
export function resetDocsForTests(locales: readonly string[]): void {
  for (const l of locales) {
    const bundle = i18next.store?.data?.[l]?.translation as Record<string, unknown> | undefined;
    if (bundle) delete bundle.docs;
  }
  loaded.clear();
  pending.clear();
  bump();
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** `true` cuando la ayuda del idioma activo ya está disponible; la pide si hace falta y se actualiza al llegar. */
export function useDocsReady(locale: Locale | string): boolean {
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    void ensureDocs(locale);
  }, [locale]);
  return loaded.has(locale);
}
