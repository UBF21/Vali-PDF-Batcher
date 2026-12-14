import { describe, expect, it } from "vitest";
import { buildMergeRequest, effectivePages, keepRanges } from "./lots";
import { DEFAULT_SETTINGS, type DocInfo, type Plan } from "./types";

const doc = (extra: Partial<DocInfo> = {}): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 100, pages: 10, status: "ok", modified: 0, ...extra });
const planOf = (pages: number): Plan => ({ lots: [{ n: 1, docs: [0], pages, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages, fill: 1, estBytes: 1, low: 0, exceeds: 0 } });
const settings = { ...DEFAULT_SETTINGS, destination: "C:/out" };

describe("páginas en blanco en lots.ts", () => {
  it("effectivePages descuenta las omitidas del archivo, ignora las repetidas o fuera de rango y no toca una pieza", () => {
    expect(effectivePages(doc())).toBe(10);
    expect(effectivePages(doc({ omitPages: [2, 5, 5, 99] }))).toBe(8);
    expect(effectivePages(doc({ pages: 4, piece: { n: 1, total: 2, from: 1, to: 4, originalPages: 10 }, omitPages: [2] }))).toBe(4);
  });

  it("keepRanges devuelve el complemento y vacío si no se omite nada del tramo", () => {
    expect(keepRanges(1, 10, [2, 5])).toEqual([{ from: 1, to: 1 }, { from: 3, to: 4 }, { from: 6, to: 10 }]);
    expect(keepRanges(1, 10, [1, 10])).toEqual([{ from: 2, to: 9 }]);
    expect(keepRanges(1, 10, [])).toEqual([]);
    expect(keepRanges(1, 5, [8])).toEqual([]);
  });

  it("la unión lleva los rangos que quedan; el documento sin omitidas no lleva ranges", () => {
    const req = buildMergeRequest([doc({ omitPages: [2, 5] })], planOf(8), settings);
    expect(req.lots[0]!.inputs[0]!.ranges).toEqual([{ from: 1, to: 1 }, { from: 3, to: 4 }, { from: 6, to: 10 }]);
    expect(req.lots[0]!.inputs[0]!.pages).toBe(10);
    expect(buildMergeRequest([doc()], planOf(10), settings).lots[0]!.inputs[0]!.ranges).toBeUndefined();
  });

  it("una pieza une su tramo menos lo omitido", () => {
    const piece = { n: 2, total: 2, from: 6, to: 10, originalPages: 10 };
    const req = buildMergeRequest([doc({ piece, pages: 5, omitPages: [8] })], planOf(4), settings);
    expect(req.lots[0]!.inputs[0]!.ranges).toEqual([{ from: 6, to: 7 }, { from: 9, to: 10 }]);
  });

  it("las detectadas que no se omiten viajan como blankMarked solo dentro del tramo", () => {
    const piece = { n: 1, total: 2, from: 1, to: 5, originalPages: 10 };
    const req = buildMergeRequest([doc({ piece, pages: 5 })], planOf(5), settings, {}, { "C:/in/a.pdf": [3, 8] });
    expect(req.lots[0]!.inputs[0]!.blankMarked).toEqual([3]);
  });
});
