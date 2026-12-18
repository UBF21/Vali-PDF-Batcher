import type { Settings } from "./types";

/**
 * Perfiles de fábrica (además de «Predeterminado»): listos desde el primer arranque, de solo lectura (se duplican para editarlos).
 * Son código, no datos del usuario: nunca se guardan en `profiles.json`, así que cualquier instalación (nueva o existente) los ve
 * y una versión futura puede ajustarlos sin migrar nada. Solo usan reglas que ya existen; el resto sale de las reglas de fábrica.
 */
export type FactoryKey = "pages25" | "email" | "archive";

/** Claves de texto literales (el traductor las comprueba contra los JSON de idioma). */
export const FACTORY_NAME_KEYS = { pages25: "profiles.factory.pages25", email: "profiles.factory.email", archive: "profiles.factory.archive" } as const;
export const FACTORY_DESC_KEYS = { pages25: "profiles.factoryDesc.pages25", email: "profiles.factoryDesc.email", archive: "profiles.factoryDesc.archive" } as const;

export interface FactoryDef {
  /** Id reservado: un perfil del usuario no puede usarlo. */
  id: string;
  /** Identifica sus textos: `profiles.factory.<key>` (nombre) y `profiles.factoryDesc.<key>` (descripción). */
  key: FactoryKey;
  /** Reglas que difieren de las de fábrica. */
  rules: Partial<Pick<Settings, "maxPages" | "maxBytes" | "slackPercent" | "fillOptimize" | "verifyLevel" | "bookmarks" | "indexSheet" | "lotMetadata" | "summary" | "checkDuplicates">>;
}

export const FACTORY_DEFS: readonly FactoryDef[] = [
  { id: "factory-pages25", key: "pages25", rules: { maxPages: 25 } },
  // Tope de peso sin tope de páginas y sin holgura; «adelantar» rellena los huecos de cada lote.
  { id: "factory-email", key: "email", rules: { maxPages: null, maxBytes: 20 * 1048576, slackPercent: 0, fillOptimize: true } },
  { id: "factory-archive", key: "archive", rules: { verifyLevel: "full", bookmarks: true, indexSheet: true, lotMetadata: true, summary: true, checkDuplicates: true } },
];

export const isFactoryId = (id: string): boolean => FACTORY_DEFS.some((f) => f.id === id);
export const factoryDefOf = (id: string): FactoryDef | undefined => FACTORY_DEFS.find((x) => x.id === id);
