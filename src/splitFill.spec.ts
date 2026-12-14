// @vitest-environment jsdom
// Modo dividir (spec B) y optimizar relleno (spec A): la parte pura de la interfaz (ajustes, perfiles, petición, reporte, CSV, menú).
import { describe, expect, it } from "vitest";
import { buildMenu, flattenMenu, type MenuCtx, type MenuDoc } from "./contextMenu/menuModel";
import { edgeOf, resolveTarget } from "./contextMenu/targets";
import { buildMergeRequest, buildRows, docKey, unsplittableCount } from "./lots";
import { cutText } from "./lotText";
import { buildPlanRows } from "./planCsv";
import { RULE_KEYS, applyRules, defaultRules, parseProfiles, rulesOf, sanitizeRules, serializeProfiles } from "./profiles";
import { buildReportRows, originalPositions } from "./report";
import { effectiveLookahead, parseLookahead, sanitizeLookahead, sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type LotDoc, type LotResult, type Plan } from "./types";
import i18next from "i18next";

const doc = (name: string, pages: number, extra: Partial<DocInfo> = {}): DocInfo => ({ path: `C:/in/${name}`, name, size: 1000, pages, status: "ok", modified: 7, ...extra });
const piece = (name: string, n: number, from: number, to: number): DocInfo =>
  doc(`informe_parte${n}.pdf`, to - from + 1, { path: `C:/in/${name}`, size: 400, piece: { n, total: 3, from, to, originalPages: 120, originalSize: 1200 } });

describe("ajustes y perfiles: campos nuevos", () => {
  it("por defecto ambos modos están apagados y k = 5", () => {
    expect([DEFAULT_SETTINGS.splitOversized, DEFAULT_SETTINGS.splitAck, DEFAULT_SETTINGS.fillOptimize, DEFAULT_SETTINGS.fillLookahead]).toEqual([false, false, false, 5]);
  });
  it("sanitizeSettings: solo `true` enciende; k fuera de 1 a 20 o no entero vuelve a 5", () => {
    const s = sanitizeSettings({ splitOversized: "sí" as never, splitAck: 1 as never, fillOptimize: "true" as never, fillLookahead: 21 });
    expect([s.splitOversized, s.splitAck, s.fillOptimize, s.fillLookahead]).toEqual([false, false, false, 5]);
    expect(sanitizeSettings({ splitOversized: true, splitAck: true, fillOptimize: true, fillLookahead: 20 })).toMatchObject({ splitOversized: true, splitAck: true, fillOptimize: true, fillLookahead: 20 });
    for (const bad of [0, -3, 3.5, "7", null, Number.NaN, 21]) expect(sanitizeLookahead(bad)).toBe(5);
    expect(sanitizeLookahead(1)).toBe(1);
  });
  it("ajustes antiguos (sin los campos) cargan con ambos modos apagados", () => {
    const old = sanitizeSettings({ maxPages: 30 });
    expect([old.splitOversized, old.fillOptimize, old.fillLookahead]).toEqual([false, false, 5]);
  });
  it("parseLookahead acota a 1–20 y rechaza lo que no es número", () => {
    expect([parseLookahead("7"), parseLookahead("0"), parseLookahead("99"), parseLookahead("3,9"), parseLookahead(""), parseLookahead("x")]).toEqual([7, 1, 20, 3, null, null]);
  });
  it("effectiveLookahead: 0 si está apagado o el orden es manual", () => {
    const on = { ...DEFAULT_SETTINGS, fillOptimize: true, fillLookahead: 8 };
    expect(effectiveLookahead(on)).toBe(8);
    expect(effectiveLookahead({ ...on, order: "manual" })).toBe(0);
    expect(effectiveLookahead({ ...on, fillOptimize: false })).toBe(0);
  });
  it("las tres reglas viajan en los perfiles; un perfil antiguo conserva el plan de siempre y los valores se sanean", () => {
    for (const k of ["splitOversized", "fillOptimize", "fillLookahead"] as const) expect(RULE_KEYS).toContain(k);
    expect(sanitizeRules({ maxPages: 20 })).toMatchObject({ splitOversized: false, fillOptimize: false, fillLookahead: 5 });
    expect(sanitizeRules({ splitOversized: true, fillOptimize: true, fillLookahead: 12 })).toMatchObject({ splitOversized: true, fillOptimize: true, fillLookahead: 12 });
    expect(sanitizeRules({ splitOversized: "x", fillOptimize: 1, fillLookahead: 99 })).toMatchObject({ splitOversized: false, fillOptimize: false, fillLookahead: 5 });
    const r = { ...defaultRules(), splitOversized: true, fillOptimize: true, fillLookahead: 9 };
    expect(applyRules(DEFAULT_SETTINGS, r)).toMatchObject({ splitOversized: true, fillOptimize: true, fillLookahead: 9 });
    const stored = serializeProfiles({ profiles: [{ id: "p", name: "Mío", rules: r, updatedAt: 1 }], activeId: "p" });
    expect(parseProfiles(stored).data.profiles[0].rules).toMatchObject({ splitOversized: true, fillLookahead: 9 });
  });
  it("splitAck no es una regla: nunca entra en un perfil", () => {
    expect(Object.keys(rulesOf({ ...DEFAULT_SETTINGS, splitAck: true }))).not.toContain("splitAck");
  });
});

describe("docKey y filas", () => {
  it("sin pieza la clave es la ruta; con pieza añade el rango", () => {
    expect(docKey(doc("a.pdf", 3))).toBe("C:/in/a.pdf");
    expect(docKey(piece("informe.pdf", 2, 41, 80))).toBe("C:/in/informe.pdf#41-80");
  });
  it("las piezas de un documento tienen claves distintas aunque comparten la ruta", () => {
    const keys = [piece("informe.pdf", 1, 1, 40), piece("informe.pdf", 2, 41, 80), piece("informe.pdf", 3, 81, 120)].map(docKey);
    expect(new Set(keys).size).toBe(3);
  });
  it("buildRows marca el documento adelantado con su posición original", () => {
    const docs = [doc("a.pdf", 30), doc("b.pdf", 30), doc("c.pdf", 15)];
    const plan: Plan = {
      lots: [{ n: 1, docs: [0, 2], pages: 45, estBytes: 1, exceeds: false, advanced: [{ doc: 2, from: 3 }] }, { n: 2, docs: [1], pages: 30, estBytes: 1, exceeds: false }],
      pending: [],
      stats: { lots: 2, pages: 75, fill: 0.75, estBytes: 1, low: 0, exceeds: 0, fillBefore: 0.5, advanced: 1 },
    };
    const rows = buildRows(docs, plan).filter((r) => r.kind === "doc");
    expect(rows.map((r) => (r.kind === "doc" ? r.advancedFrom : null))).toEqual([undefined, 3, undefined]);
  });
});

describe("petición de unión con piezas y adelantados", () => {
  const docs = [doc("otro.pdf", 10), piece("informe.pdf", 1, 1, 40), piece("informe.pdf", 2, 41, 80), piece("informe.pdf", 3, 81, 120)];
  const plan: Plan = {
    lots: [
      { n: 1, docs: [0, 1], pages: 50, estBytes: 1, exceeds: false },
      { n: 2, docs: [2, 3], pages: 80, estBytes: 1, exceeds: false, advanced: [{ doc: 3, from: 4 }] },
    ],
    pending: [],
    stats: { lots: 2, pages: 130, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
  };
  const req = buildMergeRequest(docs, plan, { ...DEFAULT_SETTINGS, destination: "C:/out" });

  it("cada pieza es un rango del original, con las páginas y el peso del ARCHIVO (lo que la unión comprueba)", () => {
    const [a, b] = req.lots[0].inputs;
    expect(a).not.toHaveProperty("ranges");
    expect(b).toMatchObject({ path: "C:/in/informe.pdf", pages: 120, size: 1200, ranges: [{ from: 1, to: 40 }], piece: { n: 1, total: 3, from: 1, to: 40, originalPages: 120 } });
    expect(req.lots[1].inputs[0]).toMatchObject({ pages: 120, size: 1200, ranges: [{ from: 41, to: 80 }] });
  });
  it("el nombre del lote usa el nombre de la pieza", () => {
    expect([req.lots[0].first, req.lots[0].last, req.lots[1].last]).toEqual(["otro", "informe_parte1", "informe_parte3"]);
  });
  it("un adelantado lleva su posición original y los demás no", () => {
    expect(req.lots[1].inputs.map((i) => i.fromPos)).toEqual([undefined, 4]);
    expect(req.lots[0].inputs.every((i) => i.fromPos === undefined)).toBe(true);
  });
  it("las reglas solo declaran los modos si están encendidos (apagados, la petición es la de siempre)", () => {
    expect(req.extras.rules).not.toHaveProperty("fillLookahead");
    expect(req.extras.rules).not.toHaveProperty("splitOversized");
    const on = buildMergeRequest(docs, plan, { ...DEFAULT_SETTINGS, destination: "x", splitOversized: true, fillOptimize: true, fillLookahead: 7 });
    expect(on.extras.rules).toMatchObject({ fillLookahead: 7, splitOversized: true });
    const manual = buildMergeRequest(docs, plan, { ...DEFAULT_SETTINGS, destination: "x", fillOptimize: true, order: "manual" });
    expect(manual.extras.rules).not.toHaveProperty("fillLookahead");
  });
  it("un documento de una sola página que excede se avisa solo con el modo encendido", () => {
    const one = doc("foto.pdf", 1);
    const p: Plan = { lots: [{ n: 1, docs: [0], pages: 1, estBytes: 99, exceeds: true }], pending: [], stats: { lots: 1, pages: 1, fill: 1, estBytes: 99, low: 0, exceeds: 1 } };
    expect(unsplittableCount([one], p, true)).toBe(1);
    expect(unsplittableCount([one], p, false)).toBe(0);
    expect(unsplittableCount([doc("g.pdf", 90)], { ...p, lots: [{ ...p.lots[0], pages: 90 }] }, true)).toBe(0);
    expect(unsplittableCount([one], null, true)).toBe(0);
  });
});

const lotDoc = (name: string, over: Partial<LotDoc> = {}): LotDoc => ({ name, path: `C:/in/${name}`, pages: 3, startPage: 1, endPage: 3, size: 100, ...over });
const sealed = (n: number, docs: LotDoc[]): LotResult => ({ n, file: `Lote_${n}.pdf`, pages: 3, bytes: 1, status: "sealed", error: null, docs });
const done = (results: LotResult[]): Finished => ({ results, cancelled: false, error: null });
const col = { orderOriginal: 3, doc: 4, note: 12, dest: 13 };

describe("reporte (paridad con el CSV del motor)", () => {
  it("una pieza lleva su nombre, la ruta del original y la nota de pieza; las páginas suman las del original", () => {
    const p = (n: number, from: number, to: number) => lotDoc(`informe_parte${n}.pdf`, { path: "C:/in/informe.pdf", pages: to - from + 1, piece: { n, total: 3, from, to, originalPages: 120 } });
    const rows = buildReportRows(done([sealed(1, [p(1, 1, 40)]), sealed(2, [p(2, 41, 80)]), sealed(3, [p(3, 81, 120)])]));
    expect(rows[2][col.doc]).toBe("informe_parte2.pdf");
    expect(rows[2][5]).toBe("C:/in/informe.pdf");
    expect(rows[2][col.note]).toBe("pieza 2/3 de un documento dividido (págs 41–80 del original)");
    expect(rows.slice(1).reduce((n, r) => n + Number(r[6]), 0)).toBe(120);
  });
  it("«faltan piezas» va en destino_original y no como nota de fallo", () => {
    const d = lotDoc("informe_parte1.pdf", { original: { target: null, error: "no se movió: faltan piezas", errorMsg: { code: "engine.originals.missingPieces" } } });
    const row = buildReportRows(done([sealed(1, [d])]))[1];
    expect(row[col.dest]).toBe("no se movió: faltan piezas");
    expect(row[col.note]).not.toContain("Original no movido");
  });
  it("un adelantado ocupa su posición original en orden_original y lo dice la nota", () => {
    const c = lotDoc("c.pdf", { fromPos: 3 });
    const results = [sealed(1, [lotDoc("a.pdf"), c]), sealed(2, [lotDoc("b.pdf"), lotDoc("d.pdf")])];
    expect(originalPositions(results)).toEqual([1, 3, 2, 4]);
    const rows = buildReportRows(done(results));
    const by = (n: string) => rows.find((r) => r[col.doc] === n)!;
    expect([by("c.pdf")[2], by("c.pdf")[col.orderOriginal], by("c.pdf")[col.note]]).toEqual(["2", "3", "adelantado desde #3"]);
    expect([by("b.pdf")[col.orderOriginal], by("d.pdf")[col.orderOriginal], by("a.pdf")[col.note]]).toEqual(["2", "4", ""]);
  });
  it("sin adelantados el orden original es el corrido, como siempre", () => {
    expect(originalPositions([sealed(1, [lotDoc("a.pdf"), lotDoc("b.pdf")]), sealed(2, [lotDoc("c.pdf")])])).toEqual([1, 2, 3]);
  });
  it("un adelantado con posición fuera de rango no se pierde en 0", () => {
    expect(originalPositions([sealed(1, [lotDoc("a.pdf", { fromPos: 99 }), lotDoc("b.pdf")])]).every((p) => p >= 1)).toBe(true);
  });
});

describe("CSV del plan y cabecera del lote", () => {
  it("el plan anota la pieza y el adelantado", () => {
    const docs = [doc("a.pdf", 30), piece("informe.pdf", 2, 41, 80), doc("c.pdf", 15)];
    const plan: Plan = {
      lots: [{ n: 1, docs: [0, 2, 1], pages: 85, estBytes: 1, exceeds: false, advanced: [{ doc: 2, from: 3 }] }],
      pending: [],
      stats: { lots: 1, pages: 85, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
    };
    const notes = buildPlanRows(docs, plan).slice(1).map((r) => r[9]);
    expect(notes).toEqual(["", "adelantado desde #3", "pieza 2/3 de un documento dividido (págs 41–80 del original)"]);
  });
  it("la cabecera del lote cuenta los adelantados y no dice nada sin ellos", () => {
    const t = i18next.t.bind(i18next);
    const lot = { n: 1, docs: [0], pages: 45, estBytes: 1024, exceeds: false, advanced: [{ doc: 0, from: 3 }, { doc: 1, from: 4 }] };
    expect(cutText(t, lot, 50)).toContain("· 2 adelantados");
    expect(cutText(t, { ...lot, advanced: [{ doc: 0, from: 3 }] }, 50)).toContain("· 1 adelantado");
    expect(cutText(t, { ...lot, advanced: [] }, 50)).not.toContain("adelantado");
    expect(cutText(t, { ...lot, advanced: [{ doc: 0, from: 3 }], exceeds: true }, 50)).toMatch(/adelantado · excede el límite$/);
  });
});

describe("menú contextual de piezas", () => {
  const ctx = (over: Partial<MenuCtx> = {}): MenuCtx => ({ manualOrder: true, selected: new Set(), inDuplicateGroup: new Set(), lots: 3, canPreview: true, ...over });
  const mdoc = (over: Partial<MenuDoc> = {}): MenuDoc => ({ path: "C:/in/informe.pdf", name: "informe_parte2.pdf", status: "ok", lot: 2, piece: true, ...over });
  it("una pieza ofrece «Quitar el documento completo» y no se mueve a otro lote (con su explicación)", () => {
    const m = buildMenu({ kind: "doc", doc: mdoc(), many: [] }, ctx());
    const ids = flattenMenu(m).map((i) => i.id);
    expect(ids).toContain("up");
    const move = flattenMenu(m).find((i) => i.id === "moveTo")!;
    expect(move.disabled).toBe(true);
    expect(move.hint?.key).toBe("ctx.doc.movePieceHint");
    expect(move.children).toBeUndefined();
    const remove = m.find((i) => i.id === "remove")!;
    expect(remove.label.key).toBe("ctx.doc.removeWhole");
    expect(remove.action).toMatchObject({ type: "remove", paths: ["C:/in/informe.pdf"] });
  });
  it("un documento entero conserva su menú de siempre", () => {
    const m = buildMenu({ kind: "doc", doc: mdoc({ piece: undefined, name: "informe.pdf" }), many: [] }, ctx());
    expect(flattenMenu(m).find((i) => i.id === "moveTo")!.children?.length).toBeGreaterThan(0);
    expect(m.find((i) => i.id === "remove")!.label.key).toBe("ctx.doc.remove");
  });
  it("el clic en una pieza se resuelve a ESA pieza y subir/bajar cuenta documentos, no piezas", () => {
    const docs = [doc("a.pdf", 10), piece("informe.pdf", 1, 1, 40), piece("informe.pdf", 2, 41, 80), piece("informe.pdf", 3, 81, 120)];
    const plan: Plan = { lots: [{ n: 1, docs: [0, 1, 2, 3], pages: 130, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages: 130, fill: 1, estBytes: 1, low: 0, exceeds: 0 } };
    document.body.innerHTML = `<ul><li data-row data-path="C:/in/informe.pdf#41-80" id="p2"></li><li data-row data-path="C:/in/a.pdf" id="a"></li></ul>`;
    const t = resolveTarget(document.getElementById("p2"), docs, plan, new Set());
    expect(t).toMatchObject({ kind: "doc", doc: { name: "informe_parte2.pdf", piece: true } });
    expect(edgeOf("C:/in/informe.pdf", docs, plan)).toBe("last");
    expect(edgeOf("C:/in/a.pdf", docs, plan)).toBe("first");
  });
  it("el chip del lote cuenta una vez un documento con varias piezas dentro", () => {
    const docs = [piece("informe.pdf", 1, 1, 40), piece("informe.pdf", 2, 41, 80)];
    const plan: Plan = { lots: [{ n: 1, docs: [0, 1], pages: 80, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages: 80, fill: 1, estBytes: 1, low: 0, exceeds: 0 } };
    document.body.innerHTML = `<ul><li data-lot-cut="1" id="cut"></li></ul>`;
    const t = resolveTarget(document.getElementById("cut"), docs, plan, new Set());
    expect(t).toMatchObject({ kind: "lot", docs: [{ path: "C:/in/informe.pdf" }] });
    expect((t as { docs: unknown[] }).docs).toHaveLength(1);
  });
});
