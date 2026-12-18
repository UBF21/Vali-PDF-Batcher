import i18next from "i18next";
import { MAX_MB, MAX_PAGES, applySettingsEdit, hasLimit, sanitizeLookahead } from "./settings";
import { BLANK_ACTIONS, BLANK_SENSITIVITIES, DEFAULT_SETTINGS, NORMALIZE_MODES, NORMALIZE_TARGETS, ORIGINALS_MODES, VERIFY_LEVELS, type Conflict, type Layout, type OrderKey, type Settings } from "./types";
import { FACTORY_DEFS, FACTORY_NAME_KEYS, isFactoryId } from "./factoryProfiles";
import { asBool, asNumber, asString, fold, isRecord, versionOf, type StoreIssue } from "./versioned";

export const PROFILES_SCHEMA = 1;
export const DEFAULT_PROFILE_ID = "default";
/** Nombre RESERVADO en español (un perfil del usuario no puede llamarse así). El nombre que se muestra es `defaultProfileName()`. */
export const DEFAULT_PROFILE_NAME = "Predeterminado";
/** Cómo se llama «Predeterminado» en el idioma actual: solo presentación, el dato (id `default`) no se traduce ni se guarda. */
export const defaultProfileName = (): string => i18next.t("profiles.default");
/** «Predeterminado» en todos los idiomas: un perfil guardado con ese nombre se descarta al leer. */
const defaultKeys = (): string[] => ["es", "en"].map((lng) => fold(i18next.t("profiles.default", { lng })));
/** Nombres de los perfiles de fábrica en todos los idiomas: no se permiten al crear o renombrar, pero uno ya guardado se conserva. */
const factoryKeys = (): string[] => FACTORY_DEFS.flatMap((f) => ["es", "en"].map((lng) => fold(i18next.t(FACTORY_NAME_KEYS[f.key], { lng }))));
const reservedKeys = (): string[] => [...defaultKeys(), ...factoryKeys()];
/** «Predeterminado» y los de fábrica: de solo lectura (no se renombran, actualizan ni borran; se duplican para editarlos). */
export { isFactoryId };
export const isBuiltInId = (id: string): boolean => id === DEFAULT_PROFILE_ID || isFactoryId(id);
export const MAX_NAME = 60;

/**
 * Reglas que guarda un perfil (spec §5.16): límites, orden, salida, originales y opciones del reporte.
 * Nunca el destino, la vista ni la bienvenida, y jamás contraseñas ni rutas de documentos.
 */
export const RULE_KEYS = [
  "maxPages",
  "maxBytes",
  "slackPercent",
  "exceedsIgnoresSlack",
  "order",
  "descending",
  "layout",
  "conflict",
  "template",
  "checkDuplicates",
  "originals",
  "originalsDir",
  "bookmarks",
  "summary",
  "lotMetadata",
  "indexSheet",
  "encryptOutput",
  "encryptPrint",
  "encryptCopy",
  "encryptModify",
  "encryptAnnotate",
  "encryptAssemble",
  "verifyLevel",
  "verifyExhaustive",
  "recutByWeight",
  "splitOversized",
  "fillOptimize",
  "fillLookahead",
  "blankAction",
  "blankSensitivity",
  "blankAutoOmit",
  "normalizeSize",
  "normalizeTarget",
  "normalizeMode",
  "normalizeKeepOrientation",
] as const;
export type ProfileRules = Pick<Settings, (typeof RULE_KEYS)[number]>;

export interface Profile {
  id: string;
  name: string;
  rules: ProfileRules;
  updatedAt: number;
}
export interface ProfilesData {
  /** Solo los perfiles del usuario: «Predeterminado» y los de fábrica no se guardan, siempre existen. */
  profiles: Profile[];
  activeId: string;
}

const ORDER_KEYS: readonly OrderKey[] = ["natural", "name", "modified", "created", "size", "pages"];
const LAYOUTS: readonly Layout[] = ["flat", "subfolder"];
const CONFLICTS: readonly Conflict[] = ["rename", "skip", "overwrite"];

export function rulesOf(s: Settings): ProfileRules {
  return Object.fromEntries(RULE_KEYS.map((k) => [k, s[k]])) as ProfileRules;
}

export const defaultRules = (): ProfileRules => rulesOf(DEFAULT_SETTINGS);

/** Los ajustes con las reglas del perfil; destino, vista y bienvenida no cambian y nunca se queda el plan sin límites. */
export function applyRules(s: Settings, rules: ProfileRules): Settings {
  return applySettingsEdit(s, { ...s, ...sanitizeRules(rules) });
}

export function sameRules(a: ProfileRules, b: ProfileRules): boolean {
  return RULE_KEYS.every((k) => a[k] === b[k]);
}

const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const integer = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : fallback;

/** Un límite: null = sin límite; un número válido se acota; cualquier otra cosa vuelve al valor por defecto. */
function limit(v: unknown, min: number, max: number, fallback: number | null): number | null {
  if (v === null) return null;
  return typeof v === "number" && Number.isFinite(v) && v >= min ? Math.min(max, Math.floor(v)) : fallback;
}

function templateOf(v: unknown): string {
  const t = asString(v, DEFAULT_SETTINGS.template);
  return t.trim() === "" ? DEFAULT_SETTINGS.template : t.slice(0, 200);
}

/** Reglas válidas a partir de lo guardado: completa lo que falta, descarta campo a campo lo inválido y los campos ajenos. */
export function sanitizeRules(raw: unknown): ProfileRules {
  const r = isRecord(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const rules: ProfileRules = {
    maxPages: limit(r.maxPages, 1, MAX_PAGES, d.maxPages),
    maxBytes: limit(r.maxBytes, 1, MAX_MB * 1048576, d.maxBytes),
    slackPercent: integer(r.slackPercent, 0, 50, d.slackPercent),
    exceedsIgnoresSlack: asBool(r.exceedsIgnoresSlack, d.exceedsIgnoresSlack),
    order: oneOf(r.order, ORDER_KEYS, d.order),
    descending: asBool(r.descending, d.descending),
    layout: oneOf(r.layout, LAYOUTS, d.layout),
    conflict: oneOf(r.conflict, CONFLICTS, d.conflict),
    template: templateOf(r.template),
    checkDuplicates: asBool(r.checkDuplicates, d.checkDuplicates),
    originals: oneOf(r.originals, ORIGINALS_MODES, d.originals),
    originalsDir: asString(r.originalsDir, d.originalsDir),
    bookmarks: asBool(r.bookmarks, d.bookmarks),
    summary: asBool(r.summary, d.summary),
    lotMetadata: asBool(r.lotMetadata, d.lotMetadata),
    indexSheet: asBool(r.indexSheet, d.indexSheet),
    // Cifrado: un perfil guarda SOLO estos interruptores; la clave se pide al unir y no existe en ningún perfil. Un perfil antiguo queda sin cifrar.
    encryptOutput: r.encryptOutput === true,
    encryptPrint: asBool(r.encryptPrint, d.encryptPrint),
    encryptCopy: asBool(r.encryptCopy, d.encryptCopy),
    encryptModify: asBool(r.encryptModify, d.encryptModify),
    encryptAnnotate: asBool(r.encryptAnnotate, d.encryptAnnotate),
    encryptAssemble: asBool(r.encryptAssemble, d.encryptAssemble),
    verifyLevel: oneOf(r.verifyLevel, VERIFY_LEVELS, d.verifyLevel),
    verifyExhaustive: r.verifyExhaustive === true,
    // Activo salvo que el perfil lo tenga apagado a propósito (un perfil antiguo sin el campo lo trae activo).
    recutByWeight: r.recutByWeight !== false,
    // Opcionales y apagados por defecto: un perfil antiguo (sin los campos) conserva el plan de siempre.
    splitOversized: r.splitOversized === true,
    fillOptimize: r.fillOptimize === true,
    fillLookahead: sanitizeLookahead(r.fillLookahead),
    // Páginas en blanco: un perfil antiguo (sin los campos) conserva el plan de siempre.
    blankAction: oneOf(r.blankAction, BLANK_ACTIONS, d.blankAction),
    blankSensitivity: oneOf(r.blankSensitivity, BLANK_SENSITIVITIES, d.blankSensitivity),
    blankAutoOmit: r.blankAutoOmit === true,
    // Tamaño de página: un perfil antiguo (sin los campos) conserva la salida de siempre; `fillAck` NO es una regla (es del usuario).
    normalizeSize: r.normalizeSize === true,
    normalizeTarget: oneOf(r.normalizeTarget, NORMALIZE_TARGETS, d.normalizeTarget),
    normalizeMode: oneOf(r.normalizeMode, NORMALIZE_MODES, d.normalizeMode),
    normalizeKeepOrientation: r.normalizeKeepOrientation !== false,
  };
  return hasLimit(rules) ? rules : { ...rules, maxPages: d.maxPages, maxBytes: d.maxBytes };
}

/** Motivo por el que el nombre no sirve, o null. `exceptId`: el perfil que se está renombrando. */
export function validateName(name: string, profiles: Profile[], exceptId?: string): string | null {
  const clean = name.trim();
  if (clean === "") return i18next.t("profiles.err.empty");
  if (clean.length > MAX_NAME) return i18next.t("profiles.err.tooLong", { max: MAX_NAME });
  const key = fold(clean);
  const taken = reservedKeys().includes(key) || profiles.some((p) => p.id !== exceptId && fold(p.name) === key);
  return taken ? i18next.t("profiles.err.taken") : null;
}

/** «X (copia)», «X (copia 2)»…: un nombre libre que cabe en el largo máximo. */
export function uniqueCopyName(name: string, profiles: Profile[]): string {
  const fits = (suffix: string) => `${name.trim().slice(0, MAX_NAME - suffix.length).trimEnd()}${suffix}`;
  for (let n = 1; ; n++) {
    const candidate = fits(n === 1 ? i18next.t("profiles.copy") : i18next.t("profiles.copyN", { n }));
    if (validateName(candidate, profiles) === null) return candidate;
  }
}

/** Los perfiles de fábrica con el nombre en el idioma actual; sus reglas parten de las de «Predeterminado». */
export function factoryProfiles(): Profile[] {
  return FACTORY_DEFS.map((f) => ({ id: f.id, name: i18next.t(FACTORY_NAME_KEYS[f.key]), rules: sanitizeRules({ ...defaultRules(), ...f.rules }), updatedAt: 0 }));
}

/** Perfiles que se muestran: «Predeterminado», los de fábrica (siempre) y los del usuario. */
export function allProfiles(user: Profile[]): Profile[] {
  return [{ id: DEFAULT_PROFILE_ID, name: defaultProfileName(), rules: defaultRules(), updatedAt: 0 }, ...factoryProfiles(), ...user];
}

function sanitizeProfile(raw: unknown, seenIds: Set<string>, seenNames: Set<string>): Profile | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || raw.id === "" || isBuiltInId(raw.id) || seenIds.has(raw.id)) return null;
  const name = asString(raw.name, "").trim();
  const key = fold(name);
  if (name === "" || name.length > MAX_NAME || defaultKeys().includes(key) || seenNames.has(key)) return null;
  seenIds.add(raw.id);
  seenNames.add(key);
  return { id: raw.id, name, rules: sanitizeRules(raw.rules), updatedAt: asNumber(raw.updatedAt, 0) };
}

export interface ParsedProfiles {
  data: ProfilesData;
  issue: StoreIssue;
}

/** Lee lo guardado con tolerancia total: nunca lanza; lo roto se descarta y se avisa. */
export function parseProfiles(raw: unknown): ParsedProfiles {
  const empty: ProfilesData = { profiles: [], activeId: DEFAULT_PROFILE_ID };
  // Antes del versionado el almacén era un arreglo (vacío): no hay nada que recuperar.
  if (raw == null || Array.isArray(raw)) return { data: empty, issue: null };
  if (!isRecord(raw)) return { data: empty, issue: "corrupt" };
  const list = Array.isArray(raw.profiles) ? raw.profiles : [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const profiles = list.flatMap((p) => sanitizeProfile(p, ids, names) ?? []);
  const activeId = typeof raw.activeId === "string" && (isFactoryId(raw.activeId) || profiles.some((p) => p.id === raw.activeId)) ? raw.activeId : DEFAULT_PROFILE_ID;
  const issue: StoreIssue = versionOf(raw, PROFILES_SCHEMA) === "future" ? "future" : profiles.length < list.length ? "repaired" : null;
  return { data: { profiles, activeId }, issue };
}

/** Lo que se escribe en disco: versionado y filtrado campo a campo (nada ajeno, nunca contraseñas). */
export function serializeProfiles(data: ProfilesData): Record<string, unknown> {
  return {
    schemaVersion: PROFILES_SCHEMA,
    activeId: data.activeId,
    profiles: data.profiles.map((p) => ({ id: p.id, name: p.name, rules: sanitizeRules(p.rules), updatedAt: p.updatedAt })),
  };
}
