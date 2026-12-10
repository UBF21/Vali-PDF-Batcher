import { DEFAULT_SETTINGS, ORIGINALS_MODES, VIEW_MODES, type Settings } from "./types";

/** El plan necesita al menos un límite; sin ninguno `plan_lots` rechaza todo. */
export const hasLimit = (s: Pick<Settings, "maxPages" | "maxBytes">): boolean => s.maxPages != null || s.maxBytes != null;

/** Ajustes cargados de disco: completa con valores por defecto y nunca deja ambos límites vacíos. */
export function sanitizeSettings(loaded: Partial<Settings> | null | undefined): Settings {
  const merged: Settings = { ...DEFAULT_SETTINGS, ...(loaded ?? {}) };
  // Un valor guardado que no sea booleano no cuenta como «ya vio la bienvenida».
  const s: Settings = {
    ...merged,
    onboarded: typeof merged.onboarded === "boolean" ? merged.onboarded : false,
    // Un valor desconocido nunca activa copiar o mover: se vuelve a dejar los originales como están.
    originals: ORIGINALS_MODES.includes(merged.originals) ? merged.originals : DEFAULT_SETTINGS.originals,
    originalsDir: typeof merged.originalsDir === "string" ? merged.originalsDir : DEFAULT_SETTINGS.originalsDir,
    bookmarks: typeof merged.bookmarks === "boolean" ? merged.bookmarks : DEFAULT_SETTINGS.bookmarks,
    // Una vista desconocida vuelve a la lista.
    view: VIEW_MODES.includes(merged.view) ? merged.view : DEFAULT_SETTINGS.view,
    // Lo opcional solo se activa con un booleano verdadero: cualquier otro valor guardado queda apagado.
    summary: merged.summary === true,
    lotMetadata: merged.lotMetadata === true,
    indexSheet: merged.indexSheet === true,
  };
  return hasLimit(s) ? s : { ...s, maxPages: DEFAULT_SETTINGS.maxPages, maxBytes: DEFAULT_SETTINGS.maxBytes };
}

/** Ajustes tras una edición: si la edición dejaría ambos límites vacíos, se conservan los límites previos. */
export function applySettingsEdit(prev: Settings, next: Settings): Settings {
  if (hasLimit(next)) return next;
  const keep = hasLimit(prev) ? prev : DEFAULT_SETTINGS;
  return { ...next, maxPages: keep.maxPages, maxBytes: keep.maxBytes };
}

/** Holgura del límite de peso: entero de 0 a 50 (el motor rechaza más); null si el texto no es un número. */
export function parseSlack(v: string): number | null {
  const t = v.trim().replace(",", ".");
  if (t === "" || !Number.isFinite(Number(t))) return null;
  return Math.min(50, Math.max(0, Math.floor(Number(t))));
}

/** Topes que acepta el motor (src-tauri/src/models.rs: MAX_PAGES_LIMIT); MB equivalentes a MAX_BYTES_LIMIT, con margen. */
export const MAX_PAGES = 1_000_000;
export const MAX_MB = 1_000_000;

/** Vacío = «sin límite» (null); texto que no es un número = undefined (edición inválida). */
function parseNumber(v: string): number | null | undefined {
  const t = v.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** Entero >= 1 (y <= `max`) a partir del texto de un campo; vacío = sin límite; inválido = undefined. */
export function parseLimit(v: string, max = MAX_PAGES): number | null | undefined {
  const n = parseNumber(v);
  return n == null ? n : Math.min(max, Math.max(1, Math.floor(n)));
}

/**
 * Límites a partir de los textos de los campos (páginas y MB, con coma o punto decimal).
 * null si ambos están vacíos o si alguno no es un número: la edición se rechaza, no se aplica 1 en silencio.
 */
export function limitsFromText(pages: string, mb: string): Pick<Settings, "maxPages" | "maxBytes"> | null {
  const maxPages = parseLimit(pages);
  const n = parseNumber(mb);
  if (maxPages === undefined || n === undefined) return null;
  const m = n === null ? null : Math.min(MAX_MB, Math.max(1, n));
  if (maxPages === null && m === null) return null;
  return { maxPages, maxBytes: m === null ? null : Math.round(m * 1048576) };
}
