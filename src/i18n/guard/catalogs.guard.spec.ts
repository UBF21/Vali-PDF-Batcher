// Guardias de i18n sobre los catálogos reales y el código: se rompen si falta una traducción, si una variable no coincide,
// si se usa una clave inexistente o si crecen los literales en español sin migrar (ratchet con baseline).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flatten, incompletePlurals, keyDiff, keyExists, topLevelTranslations, usedKeys, variableDiff, baseKey, type Tree } from "./catalog";
import { compareBaseline, isCounted, listSources, literalCounts } from "./literals";

const srcDir = path.resolve(__dirname, "..", "..");
const load = (f: string): Record<string, string> => flatten(JSON.parse(fs.readFileSync(path.join(srcDir, "locales", f), "utf8")) as Tree);
const es = load("es.json");
const en = load("en.json");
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
      (k) => !templates.some((re) => re.test(k)) && !k.startsWith("engine.") && !k.startsWith("docs.topic.") && !k.endsWith("_note") && !used.has(k) && !joined.includes(`"${k}`) && !joined.includes(`\`${k.split(".").slice(0, -1).join(".")}.`),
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
