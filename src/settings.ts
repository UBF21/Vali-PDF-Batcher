import { DEFAULT_SETTINGS, type Settings } from "./types";

/** El plan necesita al menos un límite; sin ninguno `plan_lots` rechaza todo. */
export const hasLimit = (s: Pick<Settings, "maxPages" | "maxBytes">): boolean => s.maxPages != null || s.maxBytes != null;

/** Ajustes cargados de disco: completa con valores por defecto y nunca deja ambos límites vacíos. */
export function sanitizeSettings(loaded: Partial<Settings> | null | undefined): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...(loaded ?? {}) };
  return hasLimit(s) ? s : { ...s, maxPages: DEFAULT_SETTINGS.maxPages, maxBytes: DEFAULT_SETTINGS.maxBytes };
}

/** Ajustes tras una edición: si la edición dejaría ambos límites vacíos, se conservan los límites previos. */
export function applySettingsEdit(prev: Settings, next: Settings): Settings {
  if (hasLimit(next)) return next;
  const keep = hasLimit(prev) ? prev : DEFAULT_SETTINGS;
  return { ...next, maxPages: keep.maxPages, maxBytes: keep.maxBytes };
}

/** Entero >= 1 a partir del texto de un campo; vacío significa «sin límite». */
export const parseLimit = (v: string): number | null => (v.trim() === "" ? null : Math.max(1, Math.floor(Number(v)) || 1));

/** Límites a partir de los textos de los campos (páginas y MB); null si ambos están vacíos. */
export function limitsFromText(pages: string, mb: string): Pick<Settings, "maxPages" | "maxBytes"> | null {
  const maxPages = parseLimit(pages);
  const m = parseLimit(mb);
  if (maxPages === null && m === null) return null;
  return { maxPages, maxBytes: m === null ? null : m * 1048576 };
}
