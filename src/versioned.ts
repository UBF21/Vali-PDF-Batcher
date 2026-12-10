/** Estado de lo leído de un almacén: null = todo bien; «repaired» = se descartaron datos rotos; «corrupt» = ilegible; «future» = escrito por una versión más nueva. */
export type StoreIssue = null | "repaired" | "corrupt" | "future";

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Cadena sin acentos, en minúsculas y con `/` como separador de rutas: para comparar y buscar. */
export const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\\/g, "/")
    .toLowerCase();

export const asString = (v: unknown, fallback: string): string => (typeof v === "string" ? v : fallback);
export const asBool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
export const asNumber = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/**
 * Versión del esquema de un almacén: sin campo cuenta como la 1 (datos anteriores al versionado).
 * «future» si la escribió una versión más nueva de la app: se lee lo que se entienda pero no se sobrescribe.
 */
export function versionOf(raw: Record<string, unknown>, current: number): "ok" | "future" {
  return typeof raw.schemaVersion === "number" && raw.schemaVersion > current ? "future" : "ok";
}

/** Identificador corto y único para un perfil o una entrada del historial. */
export const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
