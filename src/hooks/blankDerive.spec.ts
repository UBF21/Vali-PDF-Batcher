import { describe, expect, it } from "vitest";
import type { BlankPage, DocInfo } from "../types";
import { cacheKey, markedPages, measurable, omittedPages, sortedUnique, withOmissions } from "./blankDerive";

const detected: Record<string, BlankPage[]> = {
  "a.pdf": [
    { page: 5, kind: "blank", inkPpm: 0 },
    { page: 2, kind: "blank", inkPpm: 0 },
    { page: 7, kind: "almostInk", inkPpm: 900 },
  ],
};
const doc = (extra: Partial<DocInfo> = {}): DocInfo => ({ path: "a.pdf", name: "a.pdf", size: 10, pages: 9, status: "ok", modified: 3, ...extra });

describe("blankDerive", () => {
  it("la clave de caché cambia con el archivo y con la sensibilidad", () => {
    expect(cacheKey(doc(), "normal")).toBe("10|3|normal");
    expect(cacheKey(doc({ size: 11 }), "normal")).not.toBe(cacheKey(doc(), "normal"));
    expect(cacheKey(doc(), "strict")).not.toBe(cacheKey(doc(), "normal"));
  });

  it("sortedUnique ordena y quita repetidas", () => {
    expect(sortedUnique([5, 2, 5, 1])).toEqual([1, 2, 5]);
  });

  it("solo se miden los documentos que abren y tienen páginas", () => {
    expect(measurable(doc())).toBe(true);
    expect(measurable(doc({ status: "corrupt" }))).toBe(false);
    expect(measurable(doc({ pages: 0 }))).toBe(false);
  });

  it("con revisión no se omite nada hasta confirmar, y solo lo confirmado que sigue detectado", () => {
    const base = { action: "omit" as const, noReview: false, detected };
    expect(omittedPages({ ...base, confirmed: {} })).toEqual({});
    expect(omittedPages({ ...base, confirmed: { "a.pdf": [5, 99, 7] } })).toEqual({ "a.pdf": [5, 7] });
  });

  it("sin revisar omite solo las «en blanco», nunca las casi en blanco", () => {
    expect(omittedPages({ action: "omit", noReview: true, detected, confirmed: {} })).toEqual({ "a.pdf": [2, 5] });
  });

  it("con «marcar» o «nada» no se omite nada", () => {
    expect(omittedPages({ action: "mark", noReview: true, detected, confirmed: { "a.pdf": [2] } })).toEqual({});
    expect(omittedPages({ action: "none", noReview: true, detected, confirmed: {} })).toEqual({});
  });

  it("las marcadas son las detectadas que no se omiten", () => {
    expect(markedPages(detected, { "a.pdf": [2, 5] })).toEqual({ "a.pdf": [7] });
    expect(markedPages(detected, { "a.pdf": [2, 5, 7] })).toEqual({});
  });

  it("withOmissions devuelve la misma lista si no hay nada y pone omitPages si lo hay", () => {
    const docs = [doc()];
    expect(withOmissions(docs, {})).toBe(docs);
    expect(withOmissions(docs, { "a.pdf": [2] })[0]!.omitPages).toEqual([2]);
    expect(withOmissions([doc({ path: "b.pdf" })], { "a.pdf": [2] })[0]!.omitPages).toBeUndefined();
  });
});
