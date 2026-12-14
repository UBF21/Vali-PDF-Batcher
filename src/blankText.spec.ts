import { describe, expect, it } from "vitest";
import { buildPlanRows, PLAN_HEADER } from "./planCsv";
import { sanitizeRules } from "./profiles";
import { buildReportRows, OMITTED_COLUMN, REPORT_HEADER } from "./report";
import { sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type LotDoc, type Plan } from "./types";

const lotDoc = (over: Partial<LotDoc> = {}): LotDoc => ({ name: "a.pdf", path: "C:/in/a.pdf", pages: 8, startPage: 1, endPage: 8, size: 100, ...over });
const finished = (docs: LotDoc[]): Finished => ({ cancelled: false, error: null, results: [{ n: 1, file: "L1.pdf", pages: 8, bytes: 1, status: "sealed", error: null, docs }] });

describe("reporte con páginas en blanco", () => {
  it("sin omitidas el CSV es el de siempre (14 columnas)", () => {
    const rows = buildReportRows(finished([lotDoc()]));
    expect(rows[0]).toEqual(REPORT_HEADER);
    expect(rows[1]).toHaveLength(REPORT_HEADER.length);
  });

  it("con omitidas añade al final «paginas_omitidas» con 2;5 y la nota", () => {
    const rows = buildReportRows(finished([lotDoc({ omitted: [2, 5] }), lotDoc({ name: "b.pdf", path: "C:/in/b.pdf" })]), [{ name: "p.pdf", status: "corrupt" } as never]);
    expect(rows[0]!.at(-1)).toBe(OMITTED_COLUMN);
    expect(rows[1]!.at(-1)).toBe("2;5");
    expect(rows[1]![REPORT_HEADER.indexOf("nota")]).toContain("páginas en blanco omitidas: 2 y 5");
    expect(rows[2]!.at(-1)).toBe("");
    for (const r of rows) expect(r).toHaveLength(REPORT_HEADER.length + 1);
  });

  it("las detectadas que no se omiten quedan anotadas", () => {
    const rows = buildReportRows(finished([lotDoc({ blankMarked: [3, 4] })]));
    expect(rows[1]![REPORT_HEADER.indexOf("nota")]).toContain("2 páginas en blanco detectadas, no omitidas");
  });
});

describe("plan CSV con páginas en blanco", () => {
  const d = (over: Partial<DocInfo> = {}): DocInfo => ({ path: "C:/in/a.pdf", name: "a.pdf", size: 1, pages: 10, status: "ok", modified: 0, ...over });
  const plan: Plan = { lots: [{ n: 1, docs: [0], pages: 8, estBytes: 1, exceeds: false }], pending: [], stats: { lots: 1, pages: 8, fill: 1, estBytes: 1, low: 0, exceeds: 0 } };

  it("sin omitidas no cambia", () => {
    expect(buildPlanRows([d()], plan)[0]).toEqual(PLAN_HEADER);
  });

  it("con omitidas cuenta las páginas que quedan y añade la columna", () => {
    const rows = buildPlanRows([d({ omitPages: [2, 5] })], plan);
    expect(rows[0]!.at(-1)).toBe("paginas_omitidas");
    expect(rows[1]![4]).toBe("8");
    expect(rows[1]![5]).toBe("1");
    expect(rows[1]![6]).toBe("8");
    expect(rows[1]!.at(-1)).toBe("2;5");
  });
});

describe("ajustes y perfiles con páginas en blanco", () => {
  it("por defecto está apagado", () => {
    expect(DEFAULT_SETTINGS.blankAction).toBe("none");
    expect(DEFAULT_SETTINGS.blankSensitivity).toBe("normal");
    expect(DEFAULT_SETTINGS.blankAutoOmit).toBe(false);
  });

  it("los valores raros vuelven al predeterminado", () => {
    const s = sanitizeSettings({ blankAction: "explotar" as never, blankSensitivity: 7 as never, blankAutoOmit: "sí" as never });
    expect([s.blankAction, s.blankSensitivity, s.blankAutoOmit]).toEqual(["none", "normal", false]);
    expect(sanitizeSettings({ blankAction: "omit", blankSensitivity: "strict", blankAutoOmit: true }).blankAction).toBe("omit");
  });

  it("un perfil antiguo sin los campos queda apagado y uno con ellos los conserva", () => {
    expect(sanitizeRules({}).blankAction).toBe("none");
    const r = sanitizeRules({ blankAction: "mark", blankSensitivity: "loose", blankAutoOmit: true });
    expect([r.blankAction, r.blankSensitivity, r.blankAutoOmit]).toEqual(["mark", "loose", true]);
  });
});
