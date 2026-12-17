import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { countLosses, featuresOf, lossesOf, lossNote, lossSummary } from "./mergeLoss";
import type { DocInfo } from "./types";

const doc = (name: string, over: Partial<DocInfo> = {}): DocInfo => ({ path: `C:/in/${name}`, name, size: 1, pages: 1, status: "ok", modified: 0, ...over });

afterEach(async () => {
  await changeLanguage("es");
});

describe("lossesOf / featuresOf", () => {
  it("devuelve los casos en orden fijo (firma, XFA, capas) y nada para un PDF normal o un historial antiguo", () => {
    expect(lossesOf({ layers: true, signed: true })).toEqual(["signed", "layers"]);
    expect(lossesOf(doc("a.pdf"))).toEqual([]);
    expect(lossesOf(undefined)).toEqual([]);
  });
  it("envía al motor solo los rasgos presentes, y nada si no hay ninguno", () => {
    expect(featuresOf(doc("f.pdf", { signed: true, xfa: false, layers: true }))).toEqual({ signed: true, layers: true });
    expect(featuresOf(doc("n.pdf", { signed: false }))).toBeUndefined();
  });
});

describe("lossNote", () => {
  it("usa los mismos textos que el reporte del motor, separados por « · »", () => {
    expect(lossNote({ signed: true, xfa: true, layers: true })).toBe(
      "firma digital invalidada al unir · formulario XFA descartado al unir · capas perdidas al unir (las ocultas pasan a verse)",
    );
    expect(lossNote({})).toBeNull();
  });
  it("en inglés", async () => {
    await changeLanguage("en");
    expect(lossNote({ xfa: true })).toBe("XFA form dropped by merging");
  });
});

describe("countLosses / lossSummary", () => {
  const docs = [doc("f.pdf", { signed: true }), doc("x.pdf", { xfa: true, layers: true }), doc("n.pdf"), undefined];
  it("cuenta documentos con algo y cada caso por separado", () => {
    expect(countLosses(docs)).toEqual({ total: 2, signed: 1, xfa: 1, layers: 1 });
    expect(countLosses([doc("n.pdf")]).total).toBe(0);
    // Las piezas de un documento dividido comparten ruta: cuentan una vez.
    const piece = (n: number) => doc("f.pdf", { signed: true, piece: { n, total: 2, from: n, to: n, originalPages: 2 } });
    expect(countLosses([piece(1), piece(2)])).toEqual({ total: 1, signed: 1, xfa: 0, layers: 0 });
  });
  it("resume en una frase con plural y la lista de casos", () => {
    expect(lossSummary(countLosses(docs))).toBe(
      "2 documentos tienen algo que la unión no conserva (1 firmado: la firma deja de ser válida, 1 formulario XFA: se descarta y 1 con capas: las ocultas pasan a verse). Si lo necesitas, conserva los originales.",
    );
    expect(lossSummary({ total: 1, signed: 2, xfa: 0, layers: 0 })).toContain("1 documento tiene algo que la unión no conserva (2 firmados: las firmas dejan de ser válidas)");
  });
  it("en inglés", async () => {
    await changeLanguage("en");
    expect(lossSummary({ total: 1, signed: 0, xfa: 0, layers: 1 })).toBe(
      "1 document has something merging does not keep (1 with layers: hidden ones become visible). If you need it, keep the original.",
    );
  });
});
