import { describe, expect, it } from "vitest";
import { baseKey, flatten, incompletePlurals, keyDiff, keyExists, topLevelTranslations, usedKeys, variableDiff, variablesOf } from "./catalog";

describe("flatten / baseKey", () => {
  it("aplana a claves con puntos", () => {
    expect(flatten({ a: { b: "x", c: { d: "y" } }, e: "z" })).toEqual({ "a.b": "x", "a.c.d": "y", e: "z" });
  });
  it("quita el sufijo de plural y solo ese", () => {
    expect(baseKey("undo.removed_one")).toBe("undo.removed");
    expect(baseKey("undo.removed_other")).toBe("undo.removed");
    expect(baseKey("undo.one_thing")).toBe("undo.one_thing");
  });
});

describe("variables", () => {
  it("encuentra {{x}} y {{x, formato}} sin repetir", () => {
    expect(variablesOf("Pesa {{real, bytes}} y el límite es {{max, bytes}} ({{real}})")).toEqual(["max", "real"]);
    expect(variablesOf("sin variables")).toEqual([]);
  });
  it("detecta una traducción que pierde o inventa una variable", () => {
    const es = { a: "Hola {{n}}", b: "x {{a}} {{b}}", c: "igual" };
    expect(variableDiff(es, { a: "Hi {{n}}", b: "x {{a}}", c: "same" })).toEqual(["b"]);
    expect(variableDiff(es, { a: "Hi {{m}}", b: "x {{a}} {{b}}", c: "same" })).toEqual(["a"]);
  });
});

describe("paridad de claves", () => {
  it("dice qué falta y qué sobra", () => {
    expect(keyDiff({ a: "1", b: "2" }, { b: "2", c: "3" })).toEqual({ missing: ["a"], extra: ["c"] });
  });
});

describe("plurales", () => {
  it("español e inglés piden one y other", () => {
    expect(incompletePlurals({ "x_one": "1", "x_other": "n" }, "es")).toEqual({});
    expect(incompletePlurals({ "x_one": "1" }, "en")).toEqual({ x: ["other"] });
  });
  it("un idioma con más categorías (ruso) pide las suyas", () => {
    expect(Object.keys(incompletePlurals({ "x_one": "1", "x_other": "n" }, "ru"))).toEqual(["x"]);
  });
});

describe("claves usadas", () => {
  it("encuentra t(), i18next.t() e i18nKey", () => {
    const src = `t("a.b"); i18next.t('c.d', { count: 1 }); <Trans i18nKey="e.f" />; t(variable); const t = 3;`;
    expect(usedKeys(src).sort()).toEqual(["a.b", "c.d", "e.f"]);
  });
  it("una clave con plural existe si existe alguna de sus formas", () => {
    expect(keyExists({ "n_one": "1", "n_other": "x" }, "n")).toBe(true);
    expect(keyExists({ "n_one": "1" }, "m")).toBe(false);
    expect(keyExists({ a: "x" }, "a")).toBe(true);
  });
});

describe("t() de nivel superior", () => {
  it("marca una constante de módulo que traduce y no una función", () => {
    const bad = `const THEMES = [t("a")];\nexport const X = t("b");`;
    expect(topLevelTranslations(bad)).toHaveLength(2);
    const ok = `const label = (l: string) => i18next.t("a", { l });\nfunction f() { return t("b"); }\n  const y = t("c");`;
    expect(topLevelTranslations(ok)).toEqual([]);
  });
});
