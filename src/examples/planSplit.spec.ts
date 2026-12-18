import { describe, expect, it } from "vitest";
import { expandSplits } from "./planSplit";
import { planLots, type PlanConfig, type PlanDoc } from "./planModel";

const MB = 1024 * 1024;
const named = (name: string, pages: number, size = 1): PlanDoc => ({ name, pages, size });
const split = (p: number | null, w: number | null, slack = 0): PlanConfig => ({ maxPages: p, maxBytes: w, slackPercent: slack, exceedsIgnoresSlack: true, splitOversized: true, fillLookahead: 0 });
const pagesOf = (ds: PlanDoc[]) => ds.map((d) => d.pages);

describe("expandSplits (casos de plan.rs)", () => {
  it("120 páginas con tope 50 son tres piezas de 40", () => {
    const out = expandSplits([named("informe.pdf", 120, 1200)], split(50, null));
    expect(pagesOf(out)).toEqual([40, 40, 40]);
    expect(out.map((d) => d.name)).toEqual(["informe_parte1.pdf", "informe_parte2.pdf", "informe_parte3.pdf"]);
    expect(out.map((d) => [d.piece!.from, d.piece!.to])).toEqual([[1, 40], [41, 80], [81, 120]]);
    expect(out.every((d) => d.size === 400 && d.piece!.total === 3)).toBe(true);
  });
  it("las piezas son equilibradas: 101 páginas dan 34, 34, 33", () => {
    expect(pagesOf(expandSplits([named("a.pdf", 101)], split(50, null)))).toEqual([34, 34, 33]);
  });
  it("los que caben, los pendientes y los de una página no se tocan", () => {
    const docs = [named("a.pdf", 50), named("one.pdf", 1, 20 * MB), named("c.pdf", 0), named("b.pdf", 51)];
    const out = expandSplits(docs, { ...split(50, null), maxBytes: 10 * MB });
    expect(out).toHaveLength(5);
    expect(out[1]).toMatchObject({ name: "one.pdf", pages: 1 });
    expect(out[3]!.name).toBe("b_parte1.pdf");
  });
  it("por peso usa una estimación proporcional", () => {
    const out = expandSplits([named("big.pdf", 100, 30 * MB)], split(null, 10 * MB));
    expect(pagesOf(out)).toEqual([25, 25, 25, 25]);
    expect(out.every((d) => d.size === 30 * MB / 4)).toBe(true);
    expect(expandSplits([named("big.pdf", 100, 30 * MB)], split(null, 10 * MB, 50)).length).toBeGreaterThan(4);
  });
  it("apenas por encima del peso se parte al menos en dos", () => {
    const out = expandSplits([named("d.pdf", 10, 10 * MB + 1)], split(null, 10 * MB));
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(pagesOf(out).reduce((a, b) => a + b, 0)).toBe(10);
  });
  it("es idempotente y después de partir nada excede", () => {
    const c = split(50, null);
    const once = expandSplits([named("a.pdf", 120)], c);
    expect(pagesOf(expandSplits(once, c))).toEqual(pagesOf(once));
    expect(planLots(once, c).stats.exceeds).toBe(0);
  });
  it("la última pieza comparte lote con los siguientes", () => {
    const c = split(50, null);
    const out = expandSplits([named("a.pdf", 102), named("b.pdf", 15)], c);
    expect(pagesOf(out)).toEqual([34, 34, 34, 15]);
    expect(planLots(out, c).lots.map((l) => l.docs)).toEqual([[0], [1], [2, 3]]);
  });
  it("las piezas conservan el color de origen (src) y los nombres sin .pdf no lo añaden", () => {
    const out = expandSplits([named("A", 5), named("B", 60)], split(25, null));
    expect(out.map((d) => [d.name, d.src])).toEqual([["A", 0], ["B_parte1", 1], ["B_parte2", 1], ["B_parte3", 1]]);
  });
});
