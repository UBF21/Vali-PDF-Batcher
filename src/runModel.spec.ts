import { describe, expect, it } from "vitest";
import { clock, deriveRun, etaSeconds } from "./runModel";
import type { Plan, Progress } from "./types";

const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 20, estBytes: 10, exceeds: false },
    { n: 2, docs: [2, 3], pages: 30, estBytes: 10, exceeds: false },
    { n: 3, docs: [4], pages: 5, estBytes: 10, exceeds: false },
  ],
  pending: [],
  stats: { lots: 3, pages: 55, fill: 1, estBytes: 30, low: 0, exceeds: 0 },
};
const prog = (o: Partial<Progress>): Progress => ({ phase: "merge", lot: 1, lotsTotal: 3, pdfsDone: 0, pagesDone: 0, lotsSealed: 0, pct: 0, ...o });

describe("deriveRun", () => {
  it("sin progreso todo está pendiente", () => {
    const m = deriveRun(null, plan, false);
    expect(m.lots.every((l) => l.status === "pending")).toBe(true);
    expect(m.current).toBeNull();
    expect(m.totalPages).toBe(55);
    expect(m.totalDocs).toBe(5);
  });
  it("reparte sellados, en curso y pendientes y calcula lo hecho dentro del lote", () => {
    const m = deriveRun(prog({ lot: 2, lotsSealed: 1, pdfsDone: 3, pagesDone: 35 }), plan, false);
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "active", "pending"]);
    expect(m.docsInLot).toBe(1);
    expect(m.pagesInLot).toBe(15);
  });
  it("en pausa el lote en curso queda pausado", () => {
    expect(deriveRun(prog({ lot: 1 }), plan, true).lots[0].status).toBe("paused");
  });
  it("cuenta como fallidos los lotes que quedaron atrás sin sellar", () => {
    const m = deriveRun(prog({ lot: 3, lotsSealed: 1 }), plan, false);
    expect(m.failed).toBe(1);
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "failed", "active"]);
  });
  it("en la fase seal el lote está completo", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 1, lotsSealed: 1, pdfsDone: 2, pagesDone: 20 }), plan, false);
    expect(m.sealing).toBe(true);
    expect(m.lots[0].status).toBe("sealed");
    expect(m.pagesInLot).toBe(20);
  });
});

describe("tiempo", () => {
  it("el estimado exige datos suficientes", () => {
    expect(etaSeconds(2, 0.5)).toBeNull();
    expect(etaSeconds(10, 0.01)).toBeNull();
    expect(etaSeconds(10, 0.5)).toBe(10);
  });
  it("clock da mm:ss", () => {
    expect(clock(65)).toBe("01:05");
    expect(clock(-3)).toBe("00:00");
  });
});
