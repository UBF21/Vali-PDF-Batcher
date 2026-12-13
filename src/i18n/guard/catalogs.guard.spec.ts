// Guardias de i18n sobre los catálogos reales y el código: se rompen si falta una traducción, si una variable no coincide,
// si se usa una clave inexistente o si crecen los literales en español sin migrar (ratchet con baseline).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flatten, incompletePlurals, keyDiff, keyExists, topLevelTranslations, usedKeys, variableDiff, baseKey, type Tree } from "./catalog";
import { TOPIC_SHAPES } from "../../docsContent";
import { compareBaseline, isCounted, listSources, literalCounts } from "./literals";

const srcDir = path.resolve(__dirname, "..", "..");
const read = (f: string): Tree => JSON.parse(fs.readFileSync(path.join(srcDir, "locales", f), "utf8")) as Tree;
/** El catálogo de un idioma completo = su archivo principal + su archivo de ayuda (`<código>.docs.json`, de carga perezosa). */
const load = (code: string): Record<string, string> => ({ ...flatten(read(`${code}.json`)), ...flatten(read(`${code}.docs.json`)) });
const es = load("es");
const en = load("en");
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, "i18n-baseline.json"), "utf8")) as Record<string, number>;

describe("catálogos es / en", () => {
  it("tienen exactamente las mismas claves", () => {
    expect(keyDiff(es, en)).toEqual({ missing: [], extra: [] });
  });
  it("cada texto usa las mismas variables en los dos idiomas", () => {
    expect(variableDiff(es, en)).toEqual([]);
  });
  it("ningún texto está vacío", () => {
    expect(Object.entries(es).filter(([, v]) => v.trim() === "")).toEqual([]);
    expect(Object.entries(en).filter(([, v]) => v.trim() === "")).toEqual([]);
  });
  it("los plurales tienen todas las formas que pide cada idioma", () => {
    expect(incompletePlurals(es, "es")).toEqual({});
    expect(incompletePlurals(en, "en")).toEqual({});
  });
});

describe("ayuda perezosa (*.docs.json)", () => {
  const pad = (i: number): string => String(i + 1).padStart(2, "0");
  /** Las claves que arma `docsContent.ts` a partir de TOPIC_SHAPES: ni una más ni una menos. */
  const expected = TOPIC_SHAPES.flatMap((s) => {
    const b = `docs.topic.${s.id}`;
    const keys = [`${b}.title`, `${b}.lead`];
    for (let i = 0; i < (s.steps ?? 0); i++) keys.push(`${b}.steps.i${pad(i)}.title`, `${b}.steps.i${pad(i)}.text`);
    for (let i = 0; i < (s.points ?? 0); i++) keys.push(`${b}.points.i${pad(i)}.title`, `${b}.points.i${pad(i)}.text`);
    if (s.example) keys.push(`${b}.example.from`, `${b}.example.to`, `${b}.example.note`);
    if (s.tip) keys.push(`${b}.tip`);
    for (let i = 0; i < (s.shortcuts ?? 0); i++) keys.push(`${b}.shortcuts.k${pad(i)}.keys`, `${b}.shortcuts.k${pad(i)}.action`);
    return keys;
  });
  const docsKeys = (c: Record<string, string>): string[] => Object.keys(c).filter((k) => k.startsWith("docs.")).sort();
  it("los archivos de ayuda tienen exactamente las claves que arma la estructura de temas, en cada idioma", () => {
    expect(docsKeys(es)).toEqual([...expected].sort());
    expect(docsKeys(en)).toEqual([...expected].sort());
  });
  it("el catálogo principal no contiene la ayuda (no infla el paquete de arranque)", () => {
    for (const code of ["es", "en"]) expect(Object.keys(flatten(read(`${code}.json`))).filter((k) => k.startsWith("docs.")), code).toEqual([]);
  });
});

const docsExpected = new Set(Object.keys(es).filter((k) => k.startsWith("docs.")));

describe("uso de claves en el código", () => {
  const files = listSources(srcDir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.(spec|d)\.(ts|tsx)$/.test(f) && !f.startsWith("i18n/guard/"));
  const sources = files.map((f) => [f, fs.readFileSync(path.join(srcDir, f), "utf8")] as const);

  it("toda clave que se pide con t() existe en el catálogo", () => {
    const missing = sources.flatMap(([f, src]) => usedKeys(src).filter((k) => !keyExists(es, k)).map((k) => `${f}: ${k}`));
    expect(missing).toEqual([]);
  });
  it("ninguna constante de módulo traduce al cargarse (congelaría el idioma)", () => {
    const bad = sources.filter(([f]) => !f.startsWith("i18n/")).flatMap(([f, src]) => topLevelTranslations(src).map((l) => `${f}: ${l}`));
    expect(bad).toEqual([]);
  });
  it("toda clave del catálogo se usa, salvo las del motor (las pide Rust) y las notas", () => {
    const used = new Set(sources.flatMap(([, src]) => usedKeys(src)));
    // Las claves también pueden armarse con prefijo dinámico: se aceptan las que tienen un uso literal con su prefijo.
    const joined = sources.map(([, s]) => s).join("\n");
    // Y con segmentos dinámicos en medio: `rules.extras.${key}.label` cubre rules.extras.<cualquiera>.label.
    const templates = [...joined.matchAll(/`([\w.]*\$\{[^}]+\}[\w.${}]*)`/g)].map(
      (m) => new RegExp(`^${(m[1] as string).split(/\$\{[^}]+\}/).map((x) => x.replace(/[.*+?^$()|[\]\\]/g, (c) => `\\${c}`)).join("[^.]+")}$`),
    );
    const unused = [...new Set(Object.keys(es).map(baseKey))].filter(
      (k) => !templates.some((re) => re.test(k)) && !k.startsWith("engine.") && !docsExpected.has(k) && !k.endsWith("_note") && !used.has(k) && !joined.includes(`"${k}`) && !joined.includes(`\`${k.split(".").slice(0, -1).join(".")}.`),
    );
    expect(unused).toEqual([]);
  });
});

describe("literales en español sin migrar (ratchet)", () => {
  it("no crece en ningún archivo y no aparecen archivos nuevos con literales", () => {
    const { grew } = compareBaseline(literalCounts(srcDir), baseline);
    expect(grew, "Hay literales nuevos en español: usa t() con una clave del catálogo (o `// i18n-ignore` si no es de interfaz).").toEqual([]);
  });
  it("el baseline no guarda archivos que ya no existen o ya no cuentan", () => {
    const stale = Object.keys(baseline).filter((f) => !isCounted(f) || !fs.existsSync(path.join(srcDir, f)));
    expect(stale).toEqual([]);
  });
});
