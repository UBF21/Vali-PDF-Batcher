import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, pickSavePath } from "./api";
import { buildPlanRows, exportPlan, PLAN_HEADER, planFileName } from "./planCsv";
import type { DocInfo, Plan } from "./types";

vi.mock("./api", () => ({ api: { exportText: vi.fn() }, pickSavePath: vi.fn() }));

const doc = (name: string, pages: number | null, status: DocInfo["status"] = "ok", readOnly = false): DocInfo => ({
  path: `C:/in/${name}`, name, size: 1000, pages, status, modified: 0, readOnly,
});
const docs = [doc("a.pdf", 10), doc("b.pdf", 5, "ok", true), doc("c.pdf", 20), doc("clave.pdf", null, "needsPassword"), doc("nube.pdf", null, "cloudOnly")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 15, estBytes: 2000, exceeds: false },
    { n: 2, docs: [2], pages: 20, estBytes: 1000, exceeds: true },
  ],
  pending: [3, 4],
  stats: { lots: 2, pages: 35, fill: 1, estBytes: 3000, low: 0, exceeds: 1 },
};

describe("buildPlanRows", () => {
  it("lleva la cabecera y una fila por documento con su rango de páginas dentro del lote", () => {
    const rows = buildPlanRows(docs, plan);
    expect(rows[0]).toEqual(PLAN_HEADER);
    expect(rows[1]).toEqual(["1", "1", "a.pdf", "C:/in/a.pdf", "10", "1", "10", "1000", "Listo para unir", ""]);
    expect(rows[2]).toEqual(["1", "2", "b.pdf", "C:/in/b.pdf", "5", "11", "15", "1000", "Listo para unir", "solo lectura (se une igualmente)"]);
    expect(rows[3]).toEqual(["2", "1", "c.pdf", "C:/in/c.pdf", "20", "1", "20", "1000", "Listo para unir", "excede el límite"]);
  });
  it("los pendientes van al final con su motivo, sin lote", () => {
    const rows = buildPlanRows(docs, plan);
    expect(rows.slice(4)).toEqual([
      ["", "", "clave.pdf", "C:/in/clave.pdf", "", "", "", "1000", "Pendiente", "Protegido: no se unirá"],
      ["", "", "nube.pdf", "C:/in/nube.pdf", "", "", "", "1000", "Pendiente", "Solo en la nube: no se unirá"],
    ]);
  });
  it("todas las filas tienen las mismas columnas y un plan vacío solo trae la cabecera", () => {
    expect(buildPlanRows(docs, plan).every((r) => r.length === PLAN_HEADER.length)).toBe(true);
    expect(buildPlanRows([], { lots: [], pending: [], stats: plan.stats })).toEqual([PLAN_HEADER]);
  });
});

describe("planFileName", () => {
  it("usa la hora local", () => {
    expect(planFileName(new Date(2026, 11, 9, 8, 5))).toBe("Plan_2026-12-09_08-05.csv");
  });
});

describe("exportPlan", () => {
  beforeEach(() => vi.resetAllMocks());
  it("pide dónde guardar y escribe el CSV (con ; y comillas)", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/Plan.csv");
    expect(await exportPlan(docs, plan)).toBe("C:/out/Plan.csv");
    const [path, content] = vi.mocked(api.exportText).mock.calls[0];
    expect(path).toBe("C:/out/Plan.csv");
    expect(content.split("\r\n")[0]).toBe(PLAN_HEADER.map((c) => `"${c}"`).join(";"));
    expect(content).toContain('"a.pdf"');
  });
  it("si se cancela el diálogo no escribe nada", async () => {
    vi.mocked(pickSavePath).mockResolvedValue(null);
    expect(await exportPlan(docs, plan)).toBeNull();
    expect(api.exportText).not.toHaveBeenCalled();
  });
});

describe("buildPlanRows: firma, XFA y capas", () => {
  it("la nota anticipa lo que la unión no conservará, con los mismos textos que el reporte", () => {
    const marked = [{ ...docs[0], signed: true }, { ...docs[1], layers: true }, docs[2], docs[3], docs[4]];
    const rows = buildPlanRows(marked, plan);
    expect(rows[1][9]).toBe("firma digital invalidada al unir");
    expect(rows[2][9]).toBe("solo lectura (se une igualmente) · capas perdidas al unir (las ocultas pasan a verse)");
    expect(rows[3][9]).toBe("excede el límite");
  });
});
