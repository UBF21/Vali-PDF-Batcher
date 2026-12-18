import { describe, expect, it } from "vitest";
import { eventAcc, finalLots, MIB, replayTo, summarize } from "./events";
import { buildLabPlan, defaultData } from "./scenarios";

const paginas = () => buildLabPlan("paginas", defaultData("paginas")).plan.events;
const adelantar = (look: boolean) => buildLabPlan("adelantar", { ...defaultData("adelantar"), look }).plan.events;

describe("replayTo", () => {
  it("el paso 0 no tiene nada colocado ni último evento", () => {
    const s = replayTo(paginas(), 0, "pages");
    expect(s).toMatchObject({ step: 0, placed: {}, lots: [], last: null, nofitDoc: null });
    expect(s.total).toBe(paginas().length);
  });
  it("aplica paso a paso: colocar, no cabe y sellar", () => {
    const ev = paginas(); // 10, 8, 9, 3, 20, 5 con tope 25: [10, 8] | [9, 3] | [20, 5]
    expect(replayTo(ev, 2, "pages").lots[0]).toMatchObject({ n: 1, docs: [0, 1], acc: 18, status: "open" });
    const s3 = replayTo(ev, 3, "pages");
    expect(s3.placed).toEqual({ 0: 1, 1: 1 });
    expect(s3.lots[0]).toMatchObject({ acc: 18, status: "sealed" });
    expect(replayTo(ev, 4, "pages").lots[1]).toMatchObject({ n: 2, docs: [2], acc: 9 });
  });
  it("el sello por «no cabe» cierra el lote y marca la sacudida del documento", () => {
    const ev = paginas();
    const i = ev.findIndex((e) => e.t === "seal");
    const s = replayTo(ev, i + 1, "pages");
    expect(s.lots[0]!.status).toBe("sealed");
    expect(s.last).toBe(ev[i]);
    expect(s.nofitDoc).toBe(ev[i]!.t === "seal" ? ev[i]!.doc : null);
    expect(replayTo(ev, i + 2, "pages").nofitDoc).toBeNull();
  });
  it("«excede» marca el lote como tal", () => {
    const ev = buildLabPlan("grande", { ...defaultData("grande"), cap: 25, vals: [12, 60, 8] }).plan.events;
    expect(replayTo(ev, ev.length, "pages").lots.every((l) => l.status !== "excess")).toBe(true); // se parte: nada excede
    const sin = buildLabPlan("paginas", { ...defaultData("paginas"), vals: [12, 60, 8] }).plan.events;
    expect(replayTo(sin, sin.length, "pages").lots.map((l) => l.status)).toEqual(["sealed", "excess", "sealed"]);
  });
  it("los adelantados quedan anotados con su salto", () => {
    const ev = adelantar(true);
    const s = replayTo(ev, ev.length, "pages");
    expect(Object.keys(s.jumped).length).toBeGreaterThan(0);
    expect(Object.values(s.jumped).every((j) => j >= 1)).toBe(true);
    expect(replayTo(adelantar(false), 99, "pages").jumped).toEqual({});
  });
  it("acota el paso a 0..eventos y es determinista", () => {
    const ev = paginas();
    expect(replayTo(ev, -4, "pages").step).toBe(0);
    expect(replayTo(ev, 999, "pages").step).toBe(ev.length);
    expect(replayTo(ev, 5, "pages")).toEqual(replayTo(ev, 5, "pages"));
  });
  it("en MB convierte los bytes a MB", () => {
    const e = { t: "place", doc: 0, lot: 1, acc: 1, bytes: 3 * MIB } as const;
    expect(eventAcc(e, "mb")).toBe(3);
    expect(eventAcc(e, "pages")).toBe(1);
  });
});

describe("summarize", () => {
  it("lotes, total, relleno y último lote del escenario por páginas", () => {
    const sm = summarize(paginas(), "pages", 25);
    expect(finalLots(paginas(), "pages")).toEqual([18, 12, 25]);
    expect(sm.total).toBe(55);
    expect(sm.lots).toBe(3);
    expect(sm.fill).toBeCloseTo(55 / 75, 9);
    expect(sm.lastLot).toBe(25);
    expect(sm.improvement).toBeNull();
  });
  it("la mejora de «Adelantar» compara con el relleno sin adelantar", () => {
    const on = buildLabPlan("adelantar", defaultData("adelantar"));
    const off = buildLabPlan("adelantar", { ...defaultData("adelantar"), look: false });
    const sm = summarize(on.plan.events, "pages", 50, on.plan.stats.fillBefore);
    expect(sm.improvement!.from).toBeCloseTo(summarize(off.plan.events, "pages", 50).fill, 9);
    expect(sm.improvement!.to).toBeGreaterThanOrEqual(sm.improvement!.from);
  });
  it("sin eventos todo es 0", () => {
    expect(summarize([], "pages", 25)).toEqual({ lots: 0, total: 0, fill: 0, lastLot: 0, improvement: null });
  });
});
