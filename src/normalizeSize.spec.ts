// Tamaño de página (spec F): ajustes, perfiles, petición al motor, resúmenes y el cálculo geométrico del recuento.
import { beforeEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { buildMergeRequest, postOf } from "./lots";
import { A4_PT, LETTER_PT, countChanges, mergeableDocs, pageChanges, targetSize, withoutOmitted, type PageSize } from "./pageSizes";
import { RULE_KEYS, applyRules, defaultRules, parseProfiles, rulesOf, sanitizeRules, serializeProfiles } from "./profiles";
import { summarizeRules } from "./profileSummary";
import { extrasSummary, sizeValue } from "./rulesSummary";
import { sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, NORMALIZE_MODES, NORMALIZE_TARGETS, type DocInfo, type Plan, type Settings } from "./types";

beforeEach(() => changeLanguage("es"));
const s = (p: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...p });

describe("ajustes y perfiles", () => {
  it("por defecto está apagado: A4, ajustar, respetar la orientación y sin aviso aceptado", () => {
    const d = DEFAULT_SETTINGS;
    expect([d.normalizeSize, d.normalizeTarget, d.normalizeMode, d.normalizeKeepOrientation, d.fillAck]).toEqual([false, "a4", "fit", true, false]);
  });
  it("un settings.json antiguo (sin los campos) carga con los valores por defecto", () => {
    const old = sanitizeSettings({ maxPages: 30 });
    expect([old.normalizeSize, old.normalizeTarget, old.normalizeMode, old.normalizeKeepOrientation, old.fillAck]).toEqual([false, "a4", "fit", true, false]);
  });
  it("sanitizeSettings: solo `true` enciende; lo desconocido vuelve al valor por defecto; solo `false` fuerza vertical", () => {
    const bad = sanitizeSettings({ normalizeSize: "sí" as never, normalizeTarget: "a3" as never, normalizeMode: "x" as never, normalizeKeepOrientation: 0 as never, fillAck: 1 as never });
    expect([bad.normalizeSize, bad.normalizeTarget, bad.normalizeMode, bad.normalizeKeepOrientation, bad.fillAck]).toEqual([false, "a4", "fit", true, false]);
    const ok = sanitizeSettings({ normalizeSize: true, normalizeTarget: "first", normalizeMode: "fill", normalizeKeepOrientation: false, fillAck: true });
    expect([ok.normalizeSize, ok.normalizeTarget, ok.normalizeMode, ok.normalizeKeepOrientation, ok.fillAck]).toEqual([true, "first", "fill", false, true]);
  });
  it("las cuatro reglas viajan en los perfiles y `fillAck` no (es del usuario)", () => {
    for (const k of ["normalizeSize", "normalizeTarget", "normalizeMode", "normalizeKeepOrientation"] as const) expect(RULE_KEYS).toContain(k);
    expect(Object.keys(rulesOf(s({ fillAck: true })))).not.toContain("fillAck");
  });
  it("un perfil antiguo conserva la salida de siempre y los valores inválidos se sanean", () => {
    expect(sanitizeRules({ maxPages: 20 })).toMatchObject({ normalizeSize: false, normalizeTarget: "a4", normalizeMode: "fit", normalizeKeepOrientation: true });
    expect(sanitizeRules({ normalizeSize: 1, normalizeTarget: "z", normalizeMode: 3, normalizeKeepOrientation: "no" })).toMatchObject({ normalizeSize: false, normalizeTarget: "a4", normalizeMode: "fit", normalizeKeepOrientation: true });
  });
  it("aplicar un perfil cambia el tamaño sin tocar `fillAck`, y sobrevive a guardar y leer", () => {
    const r = { ...defaultRules(), normalizeSize: true, normalizeTarget: "letter" as const, normalizeMode: "fill" as const, normalizeKeepOrientation: false };
    expect(applyRules(s({ fillAck: true }), r)).toMatchObject({ normalizeSize: true, normalizeTarget: "letter", normalizeMode: "fill", normalizeKeepOrientation: false, fillAck: true });
    const stored = serializeProfiles({ profiles: [{ id: "p", name: "Mío", rules: r, updatedAt: 1 }], activeId: "p" });
    expect(parseProfiles(JSON.parse(JSON.stringify(stored))).data.profiles[0].rules).toMatchObject({ normalizeSize: true, normalizeTarget: "letter", normalizeMode: "fill", normalizeKeepOrientation: false });
  });
});

describe("petición al motor", () => {
  const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 1, pages: 3, status: "ok", modified: 0 });
  const docs = [doc("a.pdf")];
  const plan: Plan = { lots: [{ n: 1, docs: [0], pages: 3, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages: 3, fill: 0.1, estBytes: 1, low: 0, exceeds: 0 } };
  it("apagado: `postOf` devuelve undefined y la petición no trae `post`", () => {
    expect(postOf(DEFAULT_SETTINGS)).toBeUndefined();
    expect("post" in buildMergeRequest(docs, plan, DEFAULT_SETTINGS)).toBe(false);
  });
  it("con opciones de tamaño pero apagado tampoco se declara nada", () => {
    expect(postOf(s({ normalizeTarget: "letter", normalizeMode: "fill", normalizeKeepOrientation: false }))).toBeUndefined();
  });
  for (const target of NORMALIZE_TARGETS)
    for (const mode of NORMALIZE_MODES)
      for (const keep of [true, false])
        it(`encendido: ${target} · ${mode} · ${keep ? "respetar" : "forzar vertical"}`, () => {
          const on = s({ normalizeSize: true, normalizeTarget: target, normalizeMode: mode, normalizeKeepOrientation: keep });
          const post = { normalize: { target: { kind: target }, mode, keepOrientation: keep } };
          expect(postOf(on)).toEqual(post);
          expect(buildMergeRequest(docs, plan, on).post).toEqual(post);
        });
  it("convive con la verificación y nunca declara el mejor esfuerzo", () => {
    const post = postOf(s({ normalizeSize: true, verifyLevel: "full" }));
    expect(post).toMatchObject({ verify: "full", normalize: { target: { kind: "a4" }, mode: "fit", keepOrientation: true } });
    expect(post).not.toHaveProperty("normalizeBestEffort");
  });
});

describe("resúmenes", () => {
  it("«A4 (ajustar)» y, si se fuerza vertical, «Carta (rellenar, vertical)»", () => {
    expect(sizeValue(DEFAULT_SETTINGS)).toBe("A4 (ajustar)");
    expect(sizeValue(s({ normalizeTarget: "letter", normalizeMode: "fill", normalizeKeepOrientation: false }))).toBe("Carta (rellenar, vertical)");
  });
  it("Extras lo nombra solo si está encendido", () => {
    expect(extrasSummary(DEFAULT_SETTINGS)).not.toContain("tamaño de página");
    expect(extrasSummary(s({ normalizeSize: true }))).toContain("tamaño de página: A4 (ajustar)");
  });
  it("el detalle del perfil la muestra solo si está encendida, en español e inglés", () => {
    const row = (label: string, on: boolean) => summarizeRules({ ...defaultRules(), normalizeSize: on }).find((x) => x.label === label)?.value;
    expect(row("Tamaño de página", false)).toBeUndefined();
    expect(row("Tamaño de página", true)).toBe("A4 (ajustar)");
    changeLanguage("en");
    expect(row("Page size", true)).toBe("A4 (fit)");
  });
});

describe("cálculo de páginas que cambian", () => {
  const a4: PageSize = [595.28, 841.89];
  const letter: PageSize = [612, 792];
  const landscape: PageSize = [841.89, 595.28];
  it("objetivos: A4, Carta y la primera página siempre en vertical", () => {
    expect(targetSize("a4", null)).toEqual(A4_PT);
    expect(targetSize("letter", null)).toEqual(LETTER_PT);
    expect(targetSize("first", [841, 595])).toEqual([595, 841]);
    expect(targetSize("first", null)).toBeNull();
  });
  it("una página que ya cumple no cambia (tolerancias del spike)", () => {
    expect(pageChanges(a4, A4_PT, "fit", true)).toBe(false);
    expect(pageChanges([595.5, 842], A4_PT, "fit", true)).toBe(false);
    expect(pageChanges(landscape, A4_PT, "fit", true)).toBe(false);
  });
  it("Carta cambia en ajustar y en rellenar; una apaisada Carta también", () => {
    expect(pageChanges(letter, A4_PT, "fit", true)).toBe(true);
    expect(pageChanges(letter, A4_PT, "fill", true)).toBe(true);
    expect(pageChanges([792, 612], A4_PT, "fit", true)).toBe(true);
  });
  it("«Forzar vertical» siempre cambia las apaisadas y deja las verticales que ya cumplen", () => {
    expect(pageChanges(landscape, A4_PT, "fit", false)).toBe(true);
    expect(pageChanges(a4, A4_PT, "fit", false)).toBe(false);
  });
  it("cuenta por documento y en total; con «primera página» el objetivo es la primera del primer documento", () => {
    const sizes = [[a4, letter], [landscape]];
    expect(countChanges(sizes, "a4", "fit", true)).toEqual({ count: 1, total: 3 });
    expect(countChanges(sizes, "a4", "fit", false)).toEqual({ count: 2, total: 3 });
    expect(countChanges(sizes, "first", "fit", true)).toEqual({ count: 1, total: 3 });
    expect(countChanges([], "a4", "fit", true)).toEqual({ count: 0, total: 0 });
  });
  it("las páginas omitidas no cuentan y un original con piezas se mira una sola vez", () => {
    expect(withoutOmitted([a4, letter, a4], [2])).toEqual([a4, a4]);
    expect(withoutOmitted([a4], undefined)).toEqual([a4]);
    const d = (path: string, status: DocInfo["status"] = "ok"): DocInfo => ({ path, name: path, size: 1, pages: 1, status, modified: 0 });
    expect(mergeableDocs([d("a"), d("a"), d("b", "corrupt"), d("c")]).map((x) => x.path)).toEqual(["a", "c"]);
  });
});
