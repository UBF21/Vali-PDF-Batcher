import { describe, expect, it } from "vitest";
import { buildMergeRequest, buildRows, canStart } from "./lots";
import { DEFAULT_SETTINGS, type DocInfo, type Plan } from "./types";

const doc = (name: string, pages: number | null, status: DocInfo["status"] = "ok"): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 100,
  pages,
  status,
  modified: 0,
});

const docs = [doc("a.pdf", 30), doc("b.pdf", 20), doc("c.pdf", 40), doc("x.pdf", null, "needsPassword")];
const plan: Plan = {
  lots: [
    { n: 1, docs: [0, 1], pages: 50, estBytes: 200, exceeds: false },
    { n: 2, docs: [2], pages: 40, estBytes: 100, exceeds: false },
  ],
  pending: [3],
  stats: { lots: 2, pages: 90, fill: 0.9, estBytes: 300, low: 0, exceeds: 0 },
};

describe("buildRows", () => {
  it("pone primero la zona de pendientes (con su cabecera) y luego un corte antes de cada lote", () => {
    const kinds = buildRows(docs, plan).map((r) => r.kind);
    expect(kinds).toEqual(["pendingHeader", "pending", "cut", "doc", "doc", "cut", "doc"]);
  });
  it("la cabecera de pendientes lleva cuántos son; sin pendientes no hay zona", () => {
    const head = buildRows(docs, plan)[0];
    expect(head).toEqual({ kind: "pendingHeader", count: 1 });
    expect(buildRows(docs, { ...plan, pending: [] }).map((r) => r.kind)).toEqual(["cut", "doc", "doc", "cut", "doc"]);
  });
});

describe("buildMergeRequest", () => {
  it("convierte el plan en trabajos de unión", () => {
    const req = buildMergeRequest(docs, plan, { ...DEFAULT_SETTINGS, destination: "C:/out" });
    expect(req.lots).toHaveLength(2);
    expect(req.lots[0].inputs.map((i) => i.pages)).toEqual([30, 20]);
    expect(req.lots[0].first).toBe("a");
    expect(req.lots[0].last).toBe("b");
    expect(req.dest).toBe("C:/out");
    expect(req.template).toBe("Lote_{n:3}_p{paginas}");
  });
});

describe("canStart", () => {
  const ok = { phase: "idle" as const, previewing: false, planPending: false, lotsCount: 2 };
  it("solo permite iniciar con plan vigente", () => {
    expect(canStart(ok)).toBe(true);
    expect(canStart({ ...ok, phase: "running" })).toBe(false);
    expect(canStart({ ...ok, phase: "finished" })).toBe(false);
    expect(canStart({ ...ok, previewing: true })).toBe(false);
    expect(canStart({ ...ok, planPending: true })).toBe(false);
    expect(canStart({ ...ok, lotsCount: 0 })).toBe(false);
  });
});

describe("buildMergeRequest casos límite", () => {
  const s = { ...DEFAULT_SETTINGS, destination: "C:/out" };
  it("plan vacío no genera lotes", () => {
    const empty: Plan = { ...plan, lots: [], pending: [] };
    expect(buildMergeRequest(docs, empty, s).lots).toEqual([]);
    expect(buildRows(docs, empty)).toEqual([]);
  });
  it("incluye lotes que exceden y excluye pendientes", () => {
    const p: Plan = { ...plan, lots: [{ ...plan.lots[0], exceeds: true }, plan.lots[1]] };
    const req = buildMergeRequest(docs, p, s);
    expect(req.lots.map((l) => l.n)).toEqual([1, 2]);
    expect(req.lots.flatMap((l) => l.inputs.map((i) => i.path))).not.toContain("C:/in/x.pdf");
  });
  it("pages null cuenta como 0", () => {
    const d = [doc("n.pdf", null)];
    const p: Plan = { ...plan, lots: [{ n: 1, docs: [0], pages: 0, estBytes: 0, exceeds: false }], pending: [] };
    expect(buildMergeRequest(d, p, s).lots[0].inputs[0].pages).toBe(0);
  });
});

describe("buildMergeRequest: huella del documento", () => {
  it("cada entrada lleva el size y el modified del documento analizado", () => {
    const d = [{ ...doc("a.pdf", 3), size: 1234, modified: 1700000000 }];
    const p: Plan = { ...plan, lots: [{ n: 1, docs: [0], pages: 3, estBytes: 0, exceeds: false }], pending: [] };
    const input = buildMergeRequest(d, p, { ...DEFAULT_SETTINGS, destination: "C:/out" }).lots[0].inputs[0];
    expect(input.size).toBe(1234);
    expect(input.modified).toBe(1700000000);
  });
});

describe("buildMergeRequest · carpeta", () => {
  const s = { ...DEFAULT_SETTINGS, destination: "C:/out" };
  it("cada lote lleva la carpeta que contiene su primer documento", () => {
    const req = buildMergeRequest(docs, plan, s);
    expect(req.lots.map((l) => l.folder)).toEqual(["in", "in"]);
  });
  it("acepta barras invertidas y rutas sin carpeta", () => {
    const d = [{ ...doc("a.pdf", 1), path: "C:\\Clientes\\Ana\\a.pdf" }, { ...doc("b.pdf", 1), path: "b.pdf" }];
    const p: Plan = {
      lots: [
        { n: 1, docs: [0], pages: 1, estBytes: 1, exceeds: false },
        { n: 2, docs: [1], pages: 1, estBytes: 1, exceeds: false },
      ],
      pending: [],
      stats: { lots: 2, pages: 2, fill: 1, estBytes: 2, low: 0, exceeds: 0 },
    };
    expect(buildMergeRequest(d, p, s).lots.map((l) => l.folder)).toEqual(["Ana", ""]);
  });
});

describe("buildMergeRequest: contraseñas", () => {
  const s = { ...DEFAULT_SETTINGS, destination: "C:/out" };
  it("sin mapa de contraseñas, todas salen nulas", () => {
    const req = buildMergeRequest(docs, plan, s);
    expect(req.lots.flatMap((l) => l.inputs).every((i) => i.password === null)).toBe(true);
  });
  it("solo lleva la contraseña de los documentos que la tienen", () => {
    const req = buildMergeRequest(docs, plan, s, { "C:/in/b.pdf": "clave-x", "C:/in/otro.pdf": "clave-y" });
    expect(req.lots[0].inputs.map((i) => i.password)).toEqual([null, "clave-x"]);
    expect(req.lots[1].inputs[0].password).toBeNull();
    expect(JSON.stringify(req)).not.toContain("clave-y");
  });
});

describe("buildMergeRequest · originales y marcadores", () => {
  const s = { ...DEFAULT_SETTINGS, destination: "C:/out" };
  it("por defecto deja los originales y pide marcadores", () => {
    const req = buildMergeRequest(docs, plan, s);
    expect(req).toMatchObject({ originals: "keep", originalsDir: "", bookmarks: true });
  });
  it("envía lo elegido: mover a una carpeta y sin marcadores", () => {
    const req = buildMergeRequest(docs, plan, { ...s, originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
    expect(req).toMatchObject({ originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
  });
});

describe("buildMergeRequest · reportes automáticos y metadatos (lote B2)", () => {
  const s = { ...DEFAULT_SETTINGS, destination: "C:/out" };
  it("por defecto no pide huellas, resumen ni metadatos; sí lleva el pendiente y las reglas", () => {
    const { extras } = buildMergeRequest(docs, plan, s);
    expect(extras).toEqual({
      locale: "es",
      hashes: false,
      summary: false,
      metadata: false,
      indexSheet: false,
      leftOut: [{ path: "C:/in/x.pdf", name: "x.pdf", status: "needsPassword" }],
      exceeds: [],
      rules: { maxPages: 50, maxBytes: null, slackPercent: 5, order: "natural", descending: false, recutByWeight: true },
    });
  });
  it("«Verificar duplicados» pide las huellas; las casillas piden el resumen y los metadatos", () => {
    const { extras } = buildMergeRequest(docs, plan, { ...s, checkDuplicates: true, summary: true, lotMetadata: true, indexSheet: true });
    expect(extras).toMatchObject({ hashes: true, summary: true, metadata: true, indexSheet: true });
  });
  it("los lotes cuyo documento excede el límite viajan aparte", () => {
    const p: Plan = { ...plan, lots: [plan.lots[0], { ...plan.lots[1], exceeds: true }] };
    expect(buildMergeRequest(docs, p, s).extras.exceeds).toEqual([2]);
  });
  it("las reglas reflejan límites y orden elegidos", () => {
    const { extras } = buildMergeRequest(docs, plan, { ...s, maxPages: null, maxBytes: 5242880, slackPercent: 10, order: "name", descending: true });
    expect(extras.rules).toEqual({ maxPages: null, maxBytes: 5242880, slackPercent: 10, order: "name", descending: true, recutByWeight: true });
  });
  it("ninguna contraseña viaja en los extras", () => {
    const req = buildMergeRequest(docs, plan, s, { "C:/in/x.pdf": "clave-secreta" });
    expect(JSON.stringify(req.extras)).not.toContain("clave-secreta");
  });
});

describe("buildMergeRequest: firma, XFA y capas", () => {
  it("envía al motor lo que la unión no conserva (para la nota del reporte) y nada en un PDF normal", () => {
    const marked = [{ ...doc("f.pdf", 30), signed: true, layers: true, xfa: false }, doc("b.pdf", 20), { ...doc("c.pdf", 40), xfa: true }, docs[3]];
    const req = buildMergeRequest(marked, plan, { ...DEFAULT_SETTINGS, destination: "C:/out" });
    expect(req.lots[0].inputs[0].features).toEqual({ signed: true, layers: true });
    expect("features" in req.lots[0].inputs[1]).toBe(false);
    expect(req.lots[1].inputs[0].features).toEqual({ xfa: true });
  });
});
