import type { ProfileRules } from "./profiles";
import type { RuleSection, Settings } from "./types";

/** Reglas de perfil que muestra cada sección del panel. */
const KEYS: Record<RuleSection, readonly (keyof ProfileRules)[]> = {
  limits: ["maxPages", "maxBytes", "slackPercent", "exceedsIgnoresSlack", "recutByWeight", "splitOversized"],
  order: ["order", "descending", "checkDuplicates", "fillOptimize", "fillLookahead"],
  output: ["layout", "conflict", "template", "originals", "originalsDir"],
  extras: ["bookmarks", "indexSheet", "lotMetadata", "summary", "blankAction", "blankSensitivity", "blankAutoOmit", "normalizeSize", "normalizeTarget", "normalizeMode", "normalizeKeepOrientation"],
};
const ORDER: readonly RuleSection[] = ["limits", "order", "output", "extras"];

/** Secciones con alguna regla distinta de la del perfil activo (para el punto de «modificado» en su cabecera). */
export function changedSections(s: Settings, base: ProfileRules | undefined): RuleSection[] {
  if (!base) return [];
  return ORDER.filter((id) => KEYS[id].some((k) => s[k] !== base[k]));
}
