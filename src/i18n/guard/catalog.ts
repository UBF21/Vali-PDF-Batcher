// Utilidades puras de los guardias de i18n. Solo sintaxis que Node 24 ejecuta tal cual (sin enums ni parámetros-propiedad):
// las usan tanto las pruebas (vitest) como los scripts `pnpm i18n:check|baseline|report`.

export type Tree = { [key: string]: string | Tree };

/** Aplana un catálogo a `{ "a.b.c": "texto" }`. */
export function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** Clave sin su sufijo de plural: `undo.removed_one` → `undo.removed`. */
export const baseKey = (key: string): string => key.replace(PLURAL_SUFFIX, "");

/** Variables `{{x}}` / `{{x, formato}}` de un texto, ordenadas y sin repetir. */
export function variablesOf(text: string): string[] {
  const names = [...text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*(?:,[^}]*)?\}\}/g)].map((m) => m[1] as string);
  return [...new Set(names)].sort();
}

/** Claves de `reference` que faltan en `other` y claves de `other` que sobran. */
export function keyDiff(reference: Record<string, string>, other: Record<string, string>): { missing: string[]; extra: string[] } {
  const ref = new Set(Object.keys(reference));
  const oth = new Set(Object.keys(other));
  return { missing: [...ref].filter((k) => !oth.has(k)).sort(), extra: [...oth].filter((k) => !ref.has(k)).sort() };
}

/** Claves cuyo conjunto de variables difiere entre los dos catálogos (solo las que existen en ambos). */
export function variableDiff(reference: Record<string, string>, other: Record<string, string>): string[] {
  return Object.keys(reference)
    .filter((k) => k in other && variablesOf(reference[k] as string).join() !== variablesOf(other[k] as string).join())
    .sort();
}

/** Grupos de plural incompletos: `{ clave: [categorías que faltan] }` para el idioma dado. */
export function incompletePlurals(catalog: Record<string, string>, locale: string): Record<string, string[]> {
  // `many` en español solo afecta a «millones de»: el catálogo no lo usa.
  const needed = new Intl.PluralRules(locale).resolvedOptions().pluralCategories.filter((c) => !(locale === "es" && c === "many"));
  const groups = new Map<string, Set<string>>();
  for (const key of Object.keys(catalog)) {
    const m = PLURAL_SUFFIX.exec(key);
    if (!m) continue;
    const base = baseKey(key);
    groups.set(base, (groups.get(base) ?? new Set()).add(m[1] as string));
  }
  const out: Record<string, string[]> = {};
  for (const [base, have] of groups) {
    const missing = needed.filter((c) => !have.has(c));
    if (missing.length > 0) out[base] = missing;
  }
  return out;
}

/** Claves de `t("…")`, `i18next.t("…")` e `i18nKey="…"` que aparecen en un código fuente (con su base de plural). */
export function usedKeys(source: string): string[] {
  const keys = new Set<string>();
  for (const m of source.matchAll(/\bt\(\s*["'`]([A-Za-z][A-Za-z0-9_.]*)["'`]/g)) keys.add(m[1] as string);
  for (const m of source.matchAll(/i18nKey=["']([A-Za-z][A-Za-z0-9_.]*)["']/g)) keys.add(m[1] as string);
  return [...keys];
}

/** ¿La clave usada existe en el catálogo (tal cual o con algún sufijo de plural)? */
export const keyExists = (catalog: Record<string, string>, key: string): boolean =>
  key in catalog || Object.keys(catalog).some((k) => baseKey(k) === key && PLURAL_SUFFIX.test(k));

/** Líneas a nivel de módulo que llaman a `t()` al evaluarse (`const X = t("…")`): congelarían el idioma al arrancar. */
export function topLevelTranslations(source: string): string[] {
  return source
    .split(/\r?\n/)
    .filter((line) => /^(export )?const \w+\s*(:[^=]+)?=/.test(line) && /\b(i18next\.)?t\(/.test(line) && !/=>|function\b/.test(line))
    .map((l) => l.trim());
}
