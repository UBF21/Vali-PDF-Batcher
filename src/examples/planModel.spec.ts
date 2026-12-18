import { describe, expect, it } from "vitest";
import { fillBefore, fillOf, planExpanded, planLookahead, planLots, planSequential, type PlanConfig, type PlanDoc } from "./planModel";

const MB = 1024 * 1024;
const doc = (pages: number, size = 1): PlanDoc => ({ name: `d${pages}.pdf`, pages, size });
const cfg = (p: number): PlanConfig => ({ maxPages: p, maxBytes: null, slackPercent: 5, exceedsIgnoresSlack: true, splitOversized: false, fillLookahead: 0 });
const look = (p: number, k: number): PlanConfig => ({ ...cfg(p), fillLookahead: k });
const weight = (w: number, slack: number): PlanConfig => ({ ...cfg(1), maxPages: null, maxBytes: w, slackPercent: slack });
const pagesOf = (r: { lots: { pages: number }[] }) => r.lots.map((l) => l.pages);
const groups = (r: { lots: { docs: number[] }[] }) => r.lots.map((l) => l.docs);

/** El mismo LCG que usan las pruebas de Rust: determinista. */
function rng(seed: number): () => number {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 33n);
  };
}

describe("planSequential (casos de plan.rs)", () => {
  it("ejemplo de la spec: 12, 6, 30, 22, 28, 31 con tope 50", () => {
    const r = planLots([12, 6, 30, 22, 28, 31].map((p) => doc(p)), cfg(50));
    expect(pagesOf(r)).toEqual([48, 50, 31]);
    expect(r.lots[0]!.docs).toEqual([0, 1, 2]);
  });
  it("un documento que excede va solo y se marca", () => {
    const r = planLots([doc(60), doc(10)], cfg(50));
    expect(pagesOf(r)).toEqual([60, 10]);
    expect(r.lots.map((l) => l.exceeds)).toEqual([true, false]);
    expect(r.stats.exceeds).toBe(1);
  });
  it("uno que excede en medio cierra el lote en curso", () => {
    expect(pagesOf(planLots([doc(20), doc(70), doc(5)], cfg(50)))).toEqual([20, 70, 5]);
  });
  it("el que no cabe pasa al lote siguiente; el llenado exacto no desborda", () => {
    expect(pagesOf(planLots([doc(49), doc(2)], cfg(50)))).toEqual([49, 2]);
    expect(pagesOf(planLots([doc(25), doc(25), doc(25)], cfg(50)))).toEqual([50, 25]);
  });
  it("la holgura de peso reduce el tope efectivo", () => {
    const docs = [doc(1, 5 * MB), doc(1, 5 * MB)];
    expect(pagesOf(planLots(docs, weight(10 * MB, 0)))).toEqual([2]);
    expect(pagesOf(planLots(docs, weight(10 * MB, 5)))).toEqual([1, 1]);
  });
  it("entre el tope con holgura y el completo no excede, pero va solo", () => {
    const mid = doc(1, 9 * MB + Math.floor((6 * MB) / 10));
    const spec = weight(10 * MB, 5);
    expect(planLots([mid], spec).lots[0]!.exceeds).toBe(false);
    expect(planLots([mid], { ...spec, exceedsIgnoresSlack: false }).lots[0]!.exceeds).toBe(true);
    expect(planLots([doc(1, 10 * MB + 1)], spec).lots[0]!.exceeds).toBe(true);
    const r = planLots([doc(1, MB), mid, doc(1, MB)], spec);
    expect(r.lots.map((l) => [l.docs, l.exceeds])).toEqual([[[0], false], [[1], false], [[2], false]]);
  });
  it("los documentos con 0 páginas son pendientes", () => {
    const r = planLots([doc(10), doc(0), doc(10)], cfg(50));
    expect(r.pending).toEqual([1]);
    expect(r.lots[0]!.docs).toEqual([0, 2]);
  });
  it("exige al menos un tope y rechaza valores absurdos", () => {
    expect(() => planLots([doc(1)], { ...cfg(1), maxPages: null })).toThrow("engine.plan.needLimit");
    expect(() => planLots([doc(1)], cfg(0))).toThrow("engine.plan.limitZero");
    expect(() => planLots([doc(1)], cfg(2_000_000))).toThrow("engine.plan.pagesTooBig");
    expect(() => planLots([doc(1)], look(50, 21))).toThrow("engine.plan.lookaheadTooBig");
    expect(() => planLots([doc(1)], look(50, 20))).not.toThrow();
  });
  it("aprovechamiento y lotes bajos", () => {
    const s = planLots([doc(50), doc(20)], cfg(50)).stats;
    expect([s.lots, s.pages, s.low]).toEqual([2, 70, 1]);
    expect(s.fill).toBeCloseTo(0.7, 9);
    expect(fillOf([], 50)).toBe(0);
    expect(fillOf([{ n: 1, docs: [0], pages: 5, estBytes: 0, exceeds: false, advanced: [] }], null)).toBe(0);
  });
});

describe("planLookahead (casos de plan.rs)", () => {
  it("tapa el hueco con el primer documento que quepa", () => {
    const docs = [30, 30, 15, 20].map((p) => doc(p));
    const seq = planLots(docs, cfg(50));
    expect(groups(seq)).toEqual([[0], [1, 2], [3]]);
    expect(seq.stats.fillBefore).toBeNull();
    const opt = planLots(docs, look(50, 5));
    expect(groups(opt)).toEqual([[0, 2], [1, 3]]);
    expect(pagesOf(opt)).toEqual([45, 50]);
    expect(opt.lots[0]!.advanced).toEqual([{ doc: 2, from: 3 }]);
    expect(opt.stats.advanced).toBe(1);
    expect(opt.stats.fill).toBeCloseTo(0.95, 9);
    expect(opt.stats.fillBefore).toBeCloseTo(95 / 150, 9);
  });
  it("solo mira k documentos adelante", () => {
    const docs = [30, 30, 40, 40, 15].map((p) => doc(p));
    expect(pagesOf(planLots(docs, look(50, 2)))).toEqual([30, 45, 40, 40]);
    expect(planLots(docs, look(50, 3)).lots[0]!.docs).toEqual([0, 4]);
  });
  it("nunca adelanta uno que excede por sí solo", () => {
    const r = planLots([30, 30, 80, 15].map((p) => doc(p)), look(50, 5));
    expect(r.lots.map((l) => [l.docs, l.exceeds])).toEqual([[[0, 3], false], [[1], false], [[2], true]]);
  });
  it("ignora los pendientes y cuenta las posiciones sin ellos", () => {
    const r = planLots([doc(30), doc(0), doc(30), doc(15)], look(50, 5));
    expect(r.pending).toEqual([1]);
    expect(r.lots[0]!.docs).toEqual([0, 3]);
    expect(r.lots[0]!.advanced).toEqual([{ doc: 3, from: 3 }]);
  });
  it("funciona con el tope de peso y entonces no hay «mejora»", () => {
    const docs = [doc(1, 6 * MB), doc(1, 6 * MB), doc(1, 3 * MB)];
    const r = planLots(docs, { ...weight(10 * MB, 0), fillLookahead: 3 });
    expect(groups(r)).toEqual([[0, 2], [1]]);
    expect(r.stats.fillBefore).toBeNull();
  });
  it("k = 0 equivale al secuencial (aleatorio con semilla)", () => {
    const next = rng(7);
    for (let i = 0; i < 200; i++) {
      const docs = Array.from({ length: 1 + (next() % 60) }, () => doc(1 + (next() % 70)));
      expect(planLookahead(docs, cfg(50), 0)).toEqual(planSequential(docs, cfg(50)));
    }
  });
});

describe("propiedades", () => {
  it("sin k: nada se pierde, el orden se conserva y ningún lote excede salvo «solo»", () => {
    const next = rng(42);
    for (let i = 0; i < 50; i++) {
      const docs = Array.from({ length: 1 + (next() % 200) }, () => doc(1 + (next() % 80)));
      const r = planLots(docs, cfg(50));
      expect(r.lots.flatMap((l) => l.docs)).toEqual(docs.map((_, j) => j));
      for (const l of r.lots) {
        expect(l.pages).toBe(l.docs.reduce((a, j) => a + docs[j]!.pages, 0));
        if (l.exceeds) expect(l.docs).toHaveLength(1);
        else expect(l.pages).toBeLessThanOrEqual(50);
      }
    }
  });
  it("con k: cada documento sale una vez, los no adelantados conservan su orden y no empeora el relleno", () => {
    const next = rng(99);
    for (let i = 0; i < 200; i++) {
      const docs = Array.from({ length: 1 + (next() % 80) }, () => doc(1 + (next() % 70)));
      const r = planLots(docs, look(50, 1 + (next() % 20)));
      const order = r.lots.flatMap((l) => l.docs);
      expect([...order].sort((a, b) => a - b)).toEqual(docs.map((_, j) => j));
      const adv = new Set(r.lots.flatMap((l) => l.advanced.map((a) => a.doc)));
      const rest = order.filter((j) => !adv.has(j));
      expect(rest.every((v, j) => j === 0 || rest[j - 1]! < v)).toBe(true);
      const base = planLots(docs, cfg(50));
      expect(r.stats.fill + 1e-9).toBeGreaterThanOrEqual(base.stats.fill);
      expect(r.lots.length).toBeLessThanOrEqual(base.lots.length);
      expect(r.stats.fillBefore).toBeCloseTo(base.stats.fill, 9);
    }
  });
  it("es determinista y no modifica la entrada", () => {
    const docs = [30, 30, 15, 20, 80].map((p) => doc(p));
    const copy = structuredClone(docs);
    expect(planLots(docs, look(50, 3))).toEqual(planLots(docs, look(50, 3)));
    expect(docs).toEqual(copy);
  });
  it("los eventos son coherentes con los lotes", () => {
    const r = planLots([30, 30, 80, 15, 4].map((p) => doc(p)), look(50, 5));
    const seals = r.events.filter((e) => e.t === "seal");
    expect(seals.map((e) => e.lot)).toEqual(r.lots.map((l) => l.n));
    expect(seals.map((e) => e.acc)).toEqual(pagesOf(r));
    expect(seals.at(-1)!.why).toBe("big"); // el 80 queda solo y es el último lote
    expect(r.events.filter((e) => e.t === "place")).toHaveLength(5);
  });
});

describe("eventos (decisiones del boceto)", () => {
  it("secuencial: nofit, before, big y last con el documento que los provoca", () => {
    const r = planLots([doc(10), doc(9), doc(20), doc(70), doc(5)], cfg(25));
    expect(r.events.filter((e) => e.t === "seal").map((e) => [e.why, e.doc, e.acc])).toEqual([
      ["nofit", 2, 19],
      ["before", 3, 20],
      ["big", 3, 70],
      ["last", undefined, 5],
    ]);
  });
  it("adelantar anota la posición `jump` en la cola", () => {
    const r = planLots([30, 30, 40, 15].map((p) => doc(p)), look(50, 3));
    expect(r.events.filter((e) => e.t === "place" && e.jump).map((e) => [e.t === "place" && e.doc, e.t === "place" && e.jump])).toEqual([[3, 2]]);
  });
});

describe("planExpanded y fillBefore", () => {
  it("parte el grande y planifica las piezas", () => {
    const c = { ...cfg(25), splitOversized: true };
    const r = planExpanded([doc(12), doc(60), doc(8)], c);
    expect(r.docs.map((d) => d.pages)).toEqual([12, 20, 20, 20, 8]);
    expect(r.docs.map((d) => d.src)).toEqual([0, 1, 1, 1, 2]);
    expect(r.stats.exceeds).toBe(0);
  });
  it("sin partir no toca los documentos", () => {
    expect(planExpanded([doc(60)], cfg(25)).docs).toHaveLength(1);
  });
  it("fillBefore es null sin lookahead o sin tope de páginas", () => {
    expect(fillBefore([doc(10)], cfg(50))).toBeNull();
    expect(fillBefore([doc(10)], { ...look(50, 3), maxPages: null, maxBytes: 100 })).toBeNull();
  });
});
