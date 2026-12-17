import { describe, expect, it } from "vitest";
import { HUGE_BYTES, HUGE_PAGES, isHuge, LONG_SECONDS, timeNotice } from "./mergeTime";
import type { DocInfo, Plan } from "./types";

const MB = 1024 * 1024;
const doc = (name: string, pages: number, size = MB, extra: Partial<DocInfo> = {}): DocInfo => ({ path: `C:/in/${name}`, name, size, pages, status: "ok", modified: 0, ...extra });
const plan = (lots: number[][], estSeconds?: number): Plan => ({
  lots: lots.map((docs, i) => ({ n: i + 1, docs, pages: 0, estBytes: 0, exceeds: false })),
  pending: [],
  stats: { lots: lots.length, pages: 0, fill: 0, estBytes: 0, low: 0, exceeds: 0, ...(estSeconds === undefined ? {} : { estSeconds }) },
});

describe("documento enorme (spec §13: más de 500 páginas o 500 MB)", () => {
  it("el límite es estricto: 500 páginas o 500 MB justos no son enormes", () => {
    expect(isHuge(doc("a.pdf", HUGE_PAGES))).toBe(false);
    expect(isHuge(doc("a.pdf", HUGE_PAGES + 1))).toBe(true);
    expect(isHuge(doc("a.pdf", 3, HUGE_BYTES))).toBe(false);
    expect(isHuge(doc("a.pdf", 3, HUGE_BYTES + 1))).toBe(true);
  });

  it("una pieza del modo dividir se mide por su archivo original", () => {
    const piece = doc("a_parte1.pdf", 50, 10 * MB, { piece: { n: 1, total: 12, from: 1, to: 50, originalPages: 600, originalSize: 120 * MB } });
    expect(isHuge(piece)).toBe(true);
    const bySize = doc("b_parte1.pdf", 2, MB, { piece: { n: 1, total: 2, from: 1, to: 2, originalPages: 4, originalSize: 600 * MB } });
    expect(isHuge(bySize)).toBe(true);
  });

  it("un documento sin páginas conocidas solo cuenta por su peso", () => {
    expect(isHuge({ ...doc("x.pdf", 0), pages: null })).toBe(false);
  });
});

describe("aviso de tiempo previo a unir", () => {
  it("sin documentos enormes y por debajo de un minuto no avisa", () => {
    expect(timeNotice(plan([[0, 1]], LONG_SECONDS - 1), [doc("a.pdf", 10), doc("b.pdf", 20)])).toBeNull();
  });

  it("un trabajo de un minuto o más avisa aunque no haya documentos enormes", () => {
    expect(timeNotice(plan([[0]], LONG_SECONDS), [doc("a.pdf", 10)])).toEqual({ seconds: LONG_SECONDS, huge: 0 });
  });

  it("un documento enorme avisa aunque la unión estimada sea corta", () => {
    expect(timeNotice(plan([[0], [1]], 4), [doc("enorme.pdf", 3000), doc("b.pdf", 5)])).toEqual({ seconds: 4, huge: 1 });
  });

  it("cuenta cada documento enorme una vez aunque esté dividido en piezas y solo los que van a un lote", () => {
    const piece = (n: number) => doc("enorme.pdf", 50, MB, { piece: { n, total: 2, from: 1, to: 50, originalPages: 900 } });
    const docs = [piece(1), piece(2), doc("pendiente.pdf", 800)];
    expect(timeNotice(plan([[0], [1]], 9), docs)).toEqual({ seconds: 9, huge: 1 });
  });

  it("un plan de una versión anterior sin estimación solo avisa por documentos enormes", () => {
    expect(timeNotice(plan([[0]]), [doc("a.pdf", 10)])).toBeNull();
    expect(timeNotice(plan([[0]]), [doc("a.pdf", 700)])).toEqual({ seconds: 0, huge: 1 });
  });
});
