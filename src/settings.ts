import { asLanguagePref } from "./i18n/detect";
import { BLANK_ACTIONS, BLANK_SENSITIVITIES, DEFAULT_SETTINGS, NORMALIZE_MODES, NORMALIZE_TARGETS, ORIGINALS_MODES, RULE_SECTIONS, THEME_MODES, VERIFY_LEVELS, VIEW_MODES, type RuleSection, type Settings } from "./types";

/** Secciones abiertas guardadas: solo las conocidas y sin repetir; si no es una lista, las de por defecto. */
function sanitizeOpenSections(v: unknown): RuleSection[] {
  if (!Array.isArray(v)) return [...DEFAULT_SETTINGS.rulesOpen];
  return RULE_SECTIONS.filter((id) => v.includes(id));
}

/** Tamaño guardado del panel de reglas (% del área): número finito entre 15 y 60; si no, el de por defecto. */
export function sanitizePanelSize(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(60, Math.max(15, Math.round(v))) : DEFAULT_SETTINGS.rulesPanelSize;
}

/** Documentos que «optimizar relleno» mira hacia adelante: máximo que acepta el motor (src-tauri/src/models.rs: MAX_LOOKAHEAD). */
export const MAX_LOOKAHEAD = 20;

/** Entero de 1 a 20; cualquier otra cosa (texto, 0, decimal, fuera de rango) vuelve al valor por defecto. */
export function sanitizeLookahead(v: unknown): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_LOOKAHEAD ? v : DEFAULT_SETTINGS.fillLookahead;
}

/** Documentos que se miran hacia adelante en el plan: 0 (apagado) si «optimizar relleno» está apagado o el orden es manual. */
export function effectiveLookahead(s: Pick<Settings, "fillOptimize" | "fillLookahead" | "order">): number {
  return s.fillOptimize && s.order !== "manual" ? s.fillLookahead : 0;
}

/** Lo que escribe una persona en el campo «Mirar hasta N»: entero acotado a 1–20; null si no es un número. */
export function parseLookahead(v: string): number | null {
  const t = v.trim().replace(",", ".");
  if (t === "" || !Number.isFinite(Number(t))) return null;
  return Math.min(MAX_LOOKAHEAD, Math.max(1, Math.floor(Number(t))));
}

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
    // Una ruta local guardada como texto; cualquier otra cosa (número, objeto) se descarta.
    lastDestination: typeof merged.lastDestination === "string" ? merged.lastDestination : DEFAULT_SETTINGS.lastDestination,
    bookmarks: typeof merged.bookmarks === "boolean" ? merged.bookmarks : DEFAULT_SETTINGS.bookmarks,
    // Una vista desconocida vuelve a la lista.
    view: VIEW_MODES.includes(merged.view) ? merged.view : DEFAULT_SETTINGS.view,
    // Un tema desconocido vuelve a seguir al sistema.
    theme: THEME_MODES.includes(merged.theme) ? merged.theme : DEFAULT_SETTINGS.theme,
    // Encendidos salvo que se haya guardado apagado a propósito.
    // Un idioma desconocido vuelve a seguir al sistema.
    language: asLanguagePref(merged.language),
    // Activo salvo que se haya guardado apagado a propósito.
    recutByWeight: merged.recutByWeight !== false,
    includeSubfolders: merged.includeSubfolders !== false,
    notifyOnFinish: merged.notifyOnFinish !== false,
    // Solo se activa con un `true` guardado: cualquier otro valor deja que la X cierre la app.
    keepInTray: merged.keepInTray === true,
    // Lo opcional solo se activa con un booleano verdadero: cualquier otro valor guardado queda apagado.
    summary: merged.summary === true,
    lotMetadata: merged.lotMetadata === true,
    indexSheet: merged.indexSheet === true,
    // Cifrado: solo interruptores (nunca una clave). Apagado salvo `true`; los permisos de por defecto salvo un booleano guardado.
    encryptOutput: merged.encryptOutput === true,
    encryptPrint: typeof merged.encryptPrint === "boolean" ? merged.encryptPrint : DEFAULT_SETTINGS.encryptPrint,
    encryptCopy: typeof merged.encryptCopy === "boolean" ? merged.encryptCopy : DEFAULT_SETTINGS.encryptCopy,
    encryptModify: typeof merged.encryptModify === "boolean" ? merged.encryptModify : DEFAULT_SETTINGS.encryptModify,
    encryptAnnotate: typeof merged.encryptAnnotate === "boolean" ? merged.encryptAnnotate : DEFAULT_SETTINGS.encryptAnnotate,
    encryptAssemble: typeof merged.encryptAssemble === "boolean" ? merged.encryptAssemble : DEFAULT_SETTINGS.encryptAssemble,
    // Un nivel desconocido vuelve a «rápida».
    verifyLevel: VERIFY_LEVELS.includes(merged.verifyLevel) ? merged.verifyLevel : DEFAULT_SETTINGS.verifyLevel,
    verifyExhaustive: merged.verifyExhaustive === true,
    splitOversized: merged.splitOversized === true,
    splitAck: merged.splitAck === true,
    fillOptimize: merged.fillOptimize === true,
    fillLookahead: sanitizeLookahead(merged.fillLookahead),
    // Páginas en blanco: un valor desconocido vuelve a «nada» / «normal» y «sin revisar» solo se activa con `true`.
    blankAction: BLANK_ACTIONS.includes(merged.blankAction) ? merged.blankAction : DEFAULT_SETTINGS.blankAction,
    blankSensitivity: BLANK_SENSITIVITIES.includes(merged.blankSensitivity) ? merged.blankSensitivity : DEFAULT_SETTINGS.blankSensitivity,
    blankAutoOmit: merged.blankAutoOmit === true,
    // Tamaño de página: apagado salvo `true`; un tamaño o modo desconocido vuelve al de por defecto; la orientación se respeta salvo `false` guardado.
    normalizeSize: merged.normalizeSize === true,
    normalizeTarget: NORMALIZE_TARGETS.includes(merged.normalizeTarget) ? merged.normalizeTarget : DEFAULT_SETTINGS.normalizeTarget,
    normalizeMode: NORMALIZE_MODES.includes(merged.normalizeMode) ? merged.normalizeMode : DEFAULT_SETTINGS.normalizeMode,
    normalizeKeepOrientation: merged.normalizeKeepOrientation !== false,
    fillAck: merged.fillAck === true,
    rulesOpen: sanitizeOpenSections(merged.rulesOpen),
    // Abierto salvo que se haya guardado cerrado a propósito.
    rulesPanelOpen: merged.rulesPanelOpen !== false,
    rulesPanelSize: sanitizePanelSize(merged.rulesPanelSize),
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
