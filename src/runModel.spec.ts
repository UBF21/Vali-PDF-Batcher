import { describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { clock, deriveRun, etaSeconds, phaseOf, stageLine } from "./runModel";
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
const prog = (o: Partial<Progress>): Progress => ({ phase: "merge", lot: 1, lotsTotal: 3, pdfsDone: 0, pagesDone: 0, lotsSealed: 0, pct: 0, outcomes: [], ...o });

const sealed = (n: number) => ({ n, status: "sealed" as const });
const failed = (n: number) => ({ n, status: "failed" as const });

describe("deriveRun", () => {
  it("sin progreso todo está pendiente y no hay fase", () => {
    const m = deriveRun(null, plan, false);
    expect(m.lots.every((l) => l.status === "pending")).toBe(true);
    expect(m.current).toBeNull();
    expect(m.stage).toBe("waiting");
    expect(phaseOf(m)).toBe(-1);
    expect(m.totalPages).toBe(55);
    expect(m.totalDocs).toBe(5);
  });
  it("reparte sellados, en curso y pendientes y calcula lo hecho dentro del lote", () => {
    const m = deriveRun(prog({ lot: 2, lotsSealed: 1, outcomes: [sealed(1)], pdfsDone: 3, pagesDone: 35 }), plan, false);
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "active", "pending"]);
    expect(m.docsInLot).toBe(1);
    expect(m.pagesInLot).toBe(15);
    expect(m.docsJoined).toBe(3);
    expect(m.pagesJoined).toBe(35);
  });
  it("cada lote con desenlace lleva el orden en que terminó (doneAt); los demás no", () => {
    const m = deriveRun(prog({ phase: "merge", lot: 2, outcomes: [failed(3), sealed(1)] }), plan, false);
    expect(m.lots.map((l) => l.doneAt)).toEqual([1, undefined, 0]);
  });
  it("el ritmo de la escena acelera con el lote en curso: ×1 en el primero, ×1,7 en el último", () => {
    expect(deriveRun(null, plan, false).pace).toBe(1);
    expect(deriveRun(prog({ lot: 1 }), plan, false).pace).toBe(1);
    expect(deriveRun(prog({ lot: 2 }), plan, false).pace).toBeCloseTo(1.35, 10);
    expect(deriveRun(prog({ lot: 3 }), plan, false).pace).toBeCloseTo(1.7, 10);
  });
  it("en pausa el lote en curso queda pausado", () => {
    expect(deriveRun(prog({ lot: 1 }), plan, true).lots[0].status).toBe("paused");
  });
  it("marca fallido el lote que el motor dice que falló, sea cual sea su posición", () => {
    const m = deriveRun(prog({ phase: "merge", lot: 3, lotsSealed: 1, outcomes: [sealed(1), failed(2)], pdfsDone: 4, pagesDone: 50 }), plan, false);
    expect(m.failed).toBe(1);
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "failed", "active"]);
  });
  it("un fallo intermitente no arrastra a los lotes sellados que lo rodean", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 3, lotsSealed: 2, outcomes: [sealed(1), failed(2), sealed(3)], pdfsDone: 5, pagesDone: 55, pct: 1 }), plan, false);
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "failed", "sealed"]);
    expect([m.sealed, m.failed]).toEqual([2, 1]);
    expect(m.docsJoined).toBe(3);
    expect(m.pagesJoined).toBe(25);
    expect(m.docsDone).toBe(5);
  });
  it("un lote que falla no se presenta como sellándose ni con documentos unidos", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 2, lotsSealed: 1, outcomes: [sealed(1), failed(2)], pdfsDone: 4, pagesDone: 50 }), plan, false);
    expect(m.current?.status).toBe("failed");
    expect(m.sealing).toBe(false);
    expect(m.docsInLot).toBe(0);
    expect(m.pagesInLot).toBe(0);
  });
  it("un lote omitido por conflicto no cuenta como fallido", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 2, outcomes: [{ n: 1, status: "skipped" }, sealed(2)], lotsSealed: 1 }), plan, false);
    expect(m.lots.map((l) => l.status)).toEqual(["skipped", "sealed", "pending"]);
    expect([m.skipped, m.failed]).toEqual([1, 0]);
  });
  it("en la fase seal de un lote sellado el lote está completo", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 1, lotsSealed: 1, outcomes: [sealed(1)], pdfsDone: 2, pagesDone: 20 }), plan, false);
    expect(m.sealing).toBe(true);
    expect(m.lots[0].status).toBe("sealed");
    expect(m.pagesInLot).toBe(20);
  });
  it("en la hoja índice el lote sigue en curso", () => {
    const m = deriveRun(prog({ phase: "index", lot: 1 }), plan, false);
    expect(m.lots[0].status).toBe("active");
    expect(m.phase).toBe("index");
  });
});

describe("fases reales", () => {
  const step = (p: Partial<Progress>) => phaseOf(deriveRun(prog(p), plan, false));
  it("cada fase anunciada por el motor enciende su paso", () => {
    expect(step({ phase: "analyze", lot: 0 })).toBe(0);
    expect(step({ phase: "group", lot: 0 })).toBe(1);
    expect(step({ phase: "merge", lot: 1 })).toBe(2);
    expect(step({ phase: "index", lot: 1 })).toBe(2);
    expect(step({ phase: "seal", lot: 3, lotsSealed: 3, outcomes: [sealed(1), sealed(2), sealed(3)] })).toBe(2);
    expect(step({ phase: "save", lot: 3 })).toBe(3);
    expect(step({ phase: "originals", lot: 3 })).toBe(3);
    expect(step({ phase: "reports", lot: 3 })).toBe(3);
  });
  it("mientras se verifica o agrupa no hay lote en curso ni documentos unidos", () => {
    const m = deriveRun(prog({ phase: "analyze", lot: 0, pdfsDone: 3 }), plan, false);
    expect(m.current).toBeNull();
    expect(m.docsDone).toBe(0);
    expect(m.lots.every((l) => l.status === "pending")).toBe(true);
  });
  it("al guardar los lotes ya tratados conservan su desenlace y no hay lote en curso", () => {
    const m = deriveRun(prog({ phase: "reports", lot: 3, lotsSealed: 2, outcomes: [sealed(1), failed(2), sealed(3)], pdfsDone: 5, pagesDone: 55 }), plan, false);
    expect(m.current).toBeNull();
    expect(m.lots.map((l) => l.status)).toEqual(["sealed", "failed", "sealed"]);
  });
  it("la línea de estado dice lo que hace el motor", () => {
    const line = (p: Partial<Progress>) => {
      const pr = prog(p);
      return stageLine(pr, deriveRun(pr, plan, false));
    };
    expect(stageLine(null, deriveRun(null, plan, false))).toBe("Preparando…");
    expect(line({ phase: "analyze", lot: 0, pdfsDone: 2 })).toBe("Verificando documentos · 2 de 5");
    expect(line({ phase: "group", lot: 0 })).toBe("Fijando 3 lotes");
    expect(line({ phase: "merge", lot: 2 })).toBe("Lote 2 de 3");
    expect(line({ phase: "originals", lot: 3 })).toBe("Guardando · moviendo los originales");
    expect(line({ phase: "reports", lot: 3 })).toBe("Guardando · escribiendo los reportes");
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

describe("deriveRun con re-corte por peso", () => {
  const mark = (n: number, part: number, status: "sealed" | "failed" = "sealed") => ({ n, status, part });
  it("sin partes extra nada cambia: extraLots 0 es lo de siempre", () => {
    const m = deriveRun(prog({ lot: 2, extraLots: 0, outcomes: [sealed(1)] }), plan, false);
    expect(m.lots.map((l) => l.label)).toEqual(["1", "2", "3"]);
    expect(m.lots.some((l) => l.extra)).toBe(false);
  });
  it("mientras re-corta, el lote sigue activo y marcado «recutting»; la parte extra aparece pendiente", () => {
    const m = deriveRun(prog({ phase: "recut", lot: 2, lotsTotal: 4, extraLots: 1, outcomes: [sealed(1)] }), plan, false);
    expect(m.lots.map((l) => [l.label, l.status])).toEqual([
      ["1", "sealed"],
      ["2", "active"],
      ["2b", "pending"],
      ["3", "pending"],
    ]);
    expect(m.lots[1].recutting).toBe(true);
    expect(m.lots[2].extra).toBe(true);
    expect(m.stage).toBe("merge");
    expect(stageLine(prog({ phase: "recut", lot: 2, extraLots: 1 }), m)).toBe("Re-cortando el lote 2 por peso…");
  });
  it("sellada la parte inicial, la activa pasa a ser la extra", () => {
    const m = deriveRun(prog({ phase: "merge", lot: 2, lotsTotal: 4, extraLots: 1, outcomes: [sealed(1), mark(2, 1)] }), plan, false);
    expect(m.lots.map((l) => [l.label, l.status])).toEqual([
      ["1", "sealed"],
      ["2", "sealed"],
      ["2b", "active"],
      ["3", "pending"],
    ]);
    expect(m.lots[2].recutting).toBe(false);
  });
  it("dos partes extra salen como 2b y 2c en orden, y las selladas conservan su desenlace", () => {
    const m = deriveRun(prog({ phase: "merge", lot: 2, lotsTotal: 5, extraLots: 2, outcomes: [mark(2, 1), mark(2, 2)] }), plan, false);
    expect(m.lots.filter((l) => l.n === 2).map((l) => [l.label, l.status])).toEqual([
      ["2", "sealed"],
      ["2b", "sealed"],
      ["2c", "active"],
    ]);
  });
  it("una parte extra fallida cuenta como fallida", () => {
    const m = deriveRun(prog({ phase: "seal", lot: 2, lotsTotal: 4, extraLots: 1, outcomes: [mark(2, 1), mark(2, 2, "failed")] }), plan, false);
    expect(m.failed).toBe(1);
    expect(m.lots.find((l) => l.label === "2b")?.status).toBe("failed");
  });
  it("las filas no cambian el total de documentos del plan", () => {
    const m = deriveRun(prog({ phase: "recut", lot: 1, lotsTotal: 4, extraLots: 1 }), plan, false);
    expect(m.totalDocs).toBe(5);
    expect(m.extraFrom).toBe(1);
  });
  it("en inglés la línea de estado también cambia", () => {
    changeLanguage("en");
    const p = prog({ phase: "recut", lot: 2, extraLots: 1 });
    expect(stageLine(p, deriveRun(p, plan, false))).toBe("Re-cutting batch 2 by weight…");
  });
});
