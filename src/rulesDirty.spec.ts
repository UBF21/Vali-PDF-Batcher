import { describe, expect, it } from "vitest";
import { changedSections } from "./rulesDirty";
import { rulesOf } from "./profiles";
import { DEFAULT_SETTINGS, type Settings } from "./types";

const base = rulesOf(DEFAULT_SETTINGS);
const edit = (p: Partial<Settings>) => changedSections({ ...DEFAULT_SETTINGS, ...p }, base);

describe("secciones que difieren del perfil activo", () => {
  it("sin perfil o sin cambios: ninguna", () => {
    expect(changedSections(DEFAULT_SETTINGS, undefined)).toEqual([]);
    expect(edit({})).toEqual([]);
  });
  it("cada regla marca solo su sección", () => {
    expect(edit({ maxPages: 20 })).toEqual(["limits"]);
    expect(edit({ slackPercent: 9 })).toEqual(["limits"]);
    expect(edit({ checkDuplicates: true })).toEqual(["order"]);
    expect(edit({ descending: true })).toEqual(["order"]);
    expect(edit({ template: "X" })).toEqual(["output"]);
    expect(edit({ originals: "move" })).toEqual(["output"]);
    expect(edit({ summary: true })).toEqual(["extras"]);
  });
  it("varias a la vez, en el orden del panel; el destino y los pliegues no cuentan", () => {
    expect(edit({ summary: true, maxPages: 3 })).toEqual(["limits", "extras"]);
    expect(edit({ destination: "C:/x", rulesOpen: [], view: "thumbs" })).toEqual([]);
  });
});

describe("re-corte por peso en el panel", () => {
  it("apagarlo marca «Límites» como modificada", () => {
    expect(edit({ recutByWeight: false })).toEqual(["limits"]);
  });
});
