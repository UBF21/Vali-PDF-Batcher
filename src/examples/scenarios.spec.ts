import { describe, expect, it } from "vitest";
import {
  addDoc,
  applySuggestion,
  buildLabPlan,
  clampCap,
  defaultData,
  docName,
  labConfig,
  MAX_DOCS,
  randomDocs,
  removeDoc,
  roundTo,
  SCENARIO_ORDER,
  SCENARIOS,
  seededRandom,
  setVal,
  stepCap,
  stepVal,
  toBytes,
  type ScenarioId,
} from "./scenarios";
import { finalLots } from "./events";

const lotsOf = (id: ScenarioId, patch: Partial<ReturnType<typeof defaultData>> = {}) => {
  const p = buildLabPlan(id, { ...defaultData(id), ...patch });
  return finalLots(p.plan.events, p.unit).map((v) => Math.round(v * 10) / 10);
};

describe("escenarios por defecto (§5.1)", () => {
  it("son cinco, en orden, con los datos de la spec", () => {
    expect(SCENARIO_ORDER).toEqual(["paginas", "peso", "adelantar", "grande", "ultimo"]);
    expect(SCENARIOS.paginas).toMatchObject({ cap: 25, vals: [10, 8, 9, 3, 20, 5], unit: "pages", presets: [15, 25, 50] });
    expect(SCENARIOS.peso).toMatchObject({ cap: 12, vals: [6.2, 4.1, 5.5, 1.8, 9.4, 2.7], unit: "mb", slackPercent: 5, presets: [6, 12, 24] });
    expect(SCENARIOS.adelantar).toMatchObject({ cap: 50, vals: [30, 22, 18, 12, 25, 8, 15], lookahead: true, presets: [30, 50, 75] });
    expect(SCENARIOS.grande).toMatchObject({ cap: 25, vals: [12, 60, 8], split: true, presets: [20, 25, 30] });
    expect(SCENARIOS.ultimo).toMatchObject({ cap: 25, vals: [9, 7, 8, 6, 10, 3], presets: [15, 20, 25] });
  });
  it("los datos de partida son copias independientes", () => {
    const d = defaultData("paginas");
    d.vals.push(1);
    expect(SCENARIOS.paginas.vals).toHaveLength(6);
    expect(defaultData("paginas").vals).toHaveLength(6);
  });
  it("resultados esperados con los datos por defecto", () => {
    expect(lotsOf("paginas")).toEqual([18, 12, 25]);
    expect(lotsOf("peso")).toEqual([10.3, 7.3, 9.4, 2.7]); // 6,2+4,1 | 5,5+1,8 | 9,4 | 2,7 (tope efectivo 11,4)
    expect(lotsOf("adelantar")).toEqual([48, 42, 40]);
    expect(lotsOf("adelantar", { look: false })).toEqual([30, 40, 45, 15]);
    expect(lotsOf("grande")).toEqual([12, 20, 20, 20, 8]);
    expect(lotsOf("ultimo")).toEqual([24, 19]);
    expect(lotsOf("ultimo", { cap: 20 })).toEqual([16, 14, 13]);
  });
});

describe("rangos y límites", () => {
  const p = SCENARIOS.paginas;
  const mb = SCENARIOS.peso;
  it("las páginas van de 1 a 999 y los MB bajan hasta 0,5", () => {
    const d = defaultData("paginas");
    expect(setVal(p, d, 0, 0).vals[0]).toBe(1);
    expect(setVal(p, d, 0, 5000).vals[0]).toBe(999);
    expect(stepVal(p, setVal(p, d, 0, 1), 0, -1).vals[0]).toBe(1);
    const m = defaultData("peso");
    expect(stepVal(mb, setVal(mb, m, 0, 0.5), 0, -1).vals[0]).toBe(0.5);
    expect(stepVal(mb, m, 0, 1).vals[0]).toBe(6.7);
    expect(setVal(mb, m, 1, 4.26).vals[1]).toBe(4.3);
  });
  it("el tope cambia ±5 pág. / ±1 MB con mínimo de 2 pasos", () => {
    expect(stepCap(p, defaultData("paginas"), 1).cap).toBe(30);
    expect(stepCap(mb, defaultData("peso"), -1).cap).toBe(11);
    let d = defaultData("paginas");
    for (let i = 0; i < 10; i++) d = stepCap(p, d, -1);
    expect(d.cap).toBe(10);
    expect(clampCap(mb, 0)).toBe(2);
  });
  it("de 1 a 8 documentos", () => {
    let d = defaultData("paginas");
    for (let i = 0; i < 10; i++) d = addDoc(p, d);
    expect(d.vals).toHaveLength(MAX_DOCS);
    for (let i = 0; i < 10; i++) d = removeDoc(d, 0);
    expect(d.vals).toHaveLength(1);
    expect(removeDoc(d, 5)).toBe(d);
  });
  it("añadir agrega ≈ 30 % del tope", () => {
    expect(addDoc(p, defaultData("paginas")).vals.at(-1)).toBe(8);
    expect(addDoc(mb, defaultData("peso")).vals.at(-1)).toBe(3.5);
  });
  it("los nombres siguen A…Z, AA…", () => {
    expect([docName(0), docName(7), docName(25), docName(26)]).toEqual(["A", "H", "Z", "AA"]);
    expect(roundTo(6.2 + 0.5, 0.5)).toBe(6.5);
  });
});

describe("aleatorio con semilla", () => {
  it("la misma semilla da lo mismo y la siguiente da otra cosa", () => {
    const p = SCENARIOS.paginas;
    const d = defaultData("paginas");
    expect(randomDocs(p, d, 1)).toEqual(randomDocs(p, d, 1));
    expect(randomDocs(p, d, 1).vals).not.toEqual(randomDocs(p, d, 2).vals);
    expect(seededRandom(3)()).toBe(seededRandom(3)());
  });
  it("genera 6 documentos entre el 10 % y el 80 % del tope (en MB, múltiplos de 0,5)", () => {
    for (const id of ["paginas", "peso"] as const) {
      const def = SCENARIOS[id];
      for (let seed = 1; seed <= 30; seed++) {
        const vals = randomDocs(def, defaultData(id), seed).vals;
        expect(vals).toHaveLength(6);
        for (const v of vals) {
          expect(v).toBeGreaterThanOrEqual(Math.max(def.valStep, def.cap * 0.1 - def.valStep / 2));
          expect(v).toBeLessThanOrEqual(def.cap * 0.8 + def.valStep / 2);
          expect(Math.abs(v / def.valStep - Math.round(v / def.valStep))).toBeLessThan(1e-9);
        }
      }
    }
  });
});

describe("«Prueba esto»", () => {
  it("cada pestaña hace lo que dice la spec", () => {
    expect(applySuggestion(SCENARIOS.paginas, defaultData("paginas")).cap).toBe(30);
    expect(applySuggestion(SCENARIOS.peso, defaultData("peso")).cap).toBe(8);
    expect(applySuggestion(SCENARIOS.adelantar, defaultData("adelantar")).look).toBe(false);
    expect(applySuggestion(SCENARIOS.grande, defaultData("grande")).vals).toEqual([12, 90, 8]);
    expect(applySuggestion(SCENARIOS.ultimo, defaultData("ultimo")).cap).toBe(20);
  });
  it("el documento grande a 90 se parte en 4 piezas equilibradas que comparten color", () => {
    const p = buildLabPlan("grande", applySuggestion(SCENARIOS.grande, defaultData("grande")));
    expect(p.docs.map((d) => [d.name, d.v, d.src])).toEqual([
      ["A", 12, 0],
      ["B_parte1", 23, 1],
      ["B_parte2", 23, 1],
      ["B_parte3", 22, 1],
      ["B_parte4", 22, 1],
      ["C", 8, 2],
    ]);
  });
});

describe("buildLabPlan y labConfig", () => {
  it("peso: usa bytes, tope efectivo con holgura y no tiene tope de páginas", () => {
    const c = labConfig(SCENARIOS.peso, defaultData("peso"));
    expect(c).toMatchObject({ maxPages: null, maxBytes: 12 * 1_048_576, slackPercent: 5, splitOversized: false, fillLookahead: 0 });
    expect(toBytes(6.2)).toBe(Math.floor((62 * 1_048_576) / 10));
    expect(buildLabPlan("peso", defaultData("peso")).eff).toBeCloseTo(11.4, 9);
  });
  it("adelantar: k = 3 solo con el interruptor encendido", () => {
    expect(labConfig(SCENARIOS.adelantar, defaultData("adelantar")).fillLookahead).toBe(3);
    expect(labConfig(SCENARIOS.adelantar, { ...defaultData("adelantar"), look: false }).fillLookahead).toBe(0);
    expect(labConfig(SCENARIOS.paginas, defaultData("paginas")).fillLookahead).toBe(0);
  });
  it("adelantar mejora el relleno y apagado no hay mejora", () => {
    const on = buildLabPlan("adelantar", defaultData("adelantar")).plan.stats;
    expect(on.fillBefore).not.toBeNull();
    expect(on.fill).toBeGreaterThanOrEqual(on.fillBefore!);
    expect(buildLabPlan("adelantar", { ...defaultData("adelantar"), look: false }).plan.stats.fillBefore).toBeNull();
  });
  it("sin partir, un documento que excede va solo y el lote se marca", () => {
    const p = buildLabPlan("paginas", { ...defaultData("paginas"), vals: [12, 60, 8] });
    expect(p.plan.lots.map((l) => l.exceeds)).toEqual([false, true, false]);
  });
  it("nada se pierde en ninguna pestaña ni con datos aleatorios", () => {
    for (const id of SCENARIO_ORDER) {
      for (let seed = 1; seed <= 20; seed++) {
        const def = SCENARIOS[id];
        const d = randomDocs(def, defaultData(id), seed);
        const p = buildLabPlan(id, d);
        expect(p.plan.lots.flatMap((l) => l.docs).sort((a, b) => a - b)).toEqual(p.docs.map((_, i) => i));
        expect(buildLabPlan(id, d)).toEqual(p);
      }
    }
  });
});
