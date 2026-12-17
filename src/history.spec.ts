import { describe, expect, it } from "vitest";
import { DEFAULT_HISTORY_LIMIT, HISTORY_SCHEMA, addEntry, buildEntry, filterEntries, parseHistory, serializeHistory, type HistoryEntry } from "./history";
import { rulesOf } from "./profiles";
import { DEFAULT_SETTINGS, type Finished, type LotResult } from "./types";

const lot = (n: number, over: Partial<LotResult> = {}): LotResult => ({
  n,
  file: `C:/out/Lote_00${n}.pdf`,
  pages: 10,
  bytes: 1000,
  status: "sealed",
  error: null,
  docs: [
    { name: "a.pdf", path: "C:/in/a.pdf", pages: 4, startPage: 1, endPage: 4, size: 10 },
    { name: "b.pdf", path: "C:/in/b.pdf", pages: 6, startPage: 5, endPage: 10, size: 10 },
  ],
  ...over,
});
const done = (over: Partial<Finished> = {}): Finished => ({ results: [lot(1), lot(2)], cancelled: false, error: null, ...over });
const ctx = {
  id: "e1",
  startedAt: 1_700_000_000_000,
  durationMs: 4200,
  settings: { ...DEFAULT_SETTINGS, destination: "C:/out" },
  profile: { id: "default", name: "Predeterminado", modified: false },
  leftOut: [] as { path: string; name: string; status: "needsPassword" }[],
};

describe("buildEntry", () => {
  it("resume fecha, destino, perfil, lotes, documentos, páginas y duración", () => {
    const e = buildEntry(done(), ctx);
    expect(e).toMatchObject({
      id: "e1",
      startedAt: 1_700_000_000_000,
      durationMs: 4200,
      destination: "C:/out",
      outcome: "ok",
      profile: { id: "default", name: "Predeterminado", modified: false },
      totals: { lots: 2, sealed: 2, failed: 0, skipped: 0, docs: 4, pages: 20 },
    });
    expect(e.rules).toEqual(rulesOf(ctx.settings));
  });

  it("guarda por lote su archivo de salida, páginas, peso y estado", () => {
    const e = buildEntry(done({ results: [lot(1), lot(2, { status: "failed", file: null, error: "No se pudo" })] }), ctx);
    expect(e.lots[0]).toMatchObject({ n: 1, file: "C:/out/Lote_001.pdf", pages: 10, bytes: 1000, status: "sealed", docs: 2 });
    expect(e.lots[1]).toMatchObject({ n: 2, file: null, status: "failed", error: "No se pudo" });
  });

  it("el motor da en file solo el nombre y en output la ruta completa: se guarda la ruta completa", () => {
    const e = buildEntry(done({ results: [lot(1, { file: "Lote_001.pdf", output: "C:/out/Lote_001.pdf" })] }), ctx);
    expect(e.lots[0].file).toBe("C:/out/Lote_001.pdf");
  });

  it("pendientes con su causa, sin ruta", () => {
    const e = buildEntry(done(), { ...ctx, leftOut: [{ path: "C:/in/p.pdf", name: "p.pdf", status: "needsPassword" }] });
    expect(e.pending).toEqual([{ name: "p.pdf", status: "needsPassword" }]);
    expect(e.outcome).toBe("warnings");
  });

  it("cancelada, con error y sin lotes se registran con su resultado", () => {
    expect(buildEntry(done({ cancelled: true }), ctx).outcome).toBe("cancelled");
    const err = buildEntry(done({ results: [], error: "boom" }), ctx);
    expect(err.outcome).toBe("failed");
    expect(err.note).toBe("boom");
    expect(buildEntry(done({ results: [] }), ctx).outcome).toBe("failed");
  });

  it("todos los lotes fallidos es «failed»; algunos fallidos es «warnings»", () => {
    expect(buildEntry(done({ results: [lot(1, { status: "failed" })] }), ctx).outcome).toBe("failed");
    expect(buildEntry(done({ results: [lot(1), lot(2, { status: "failed" })] }), ctx).outcome).toBe("warnings");
  });

  it("guarda dónde quedaron los reportes y los originales", () => {
    const e = buildEntry(
      done({ reports: { dir: "C:/out", files: [{ kind: "report", path: "C:/out/Reporte_1.csv" }], errors: [] }, originals: { mode: "copy", dir: "C:/out/Procesados" } }),
      ctx,
    );
    expect(e.reports).toEqual([{ kind: "report", path: "C:/out/Reporte_1.csv" }]);
    expect(e.originals).toEqual({ mode: "copy", dir: "C:/out/Procesados" });
  });

  it("no incluye rutas ni nombres de los documentos de origen", () => {
    const text = JSON.stringify(buildEntry(done(), ctx));
    expect(text).not.toContain("C:/in/");
    expect(text).not.toContain("a.pdf");
  });
});

describe("addEntry", () => {
  const mk = (i: number): HistoryEntry => ({ ...buildEntry(done(), ctx), id: `e${i}`, startedAt: i });
  it("pone la nueva primero", () => {
    expect(addEntry([mk(1)], mk(2), 200).map((e) => e.id)).toEqual(["e2", "e1"]);
  });
  it("recorta las más antiguas al pasar el límite", () => {
    const old = Array.from({ length: 5 }, (_, i) => mk(5 - i));
    expect(addEntry(old, mk(6), 3).map((e) => e.id)).toEqual(["e6", "e5", "e4"]);
  });
  it("el límite por defecto es 200", () => {
    expect(DEFAULT_HISTORY_LIMIT).toBe(200);
  });
});

describe("parseHistory / serializeHistory", () => {
  const e = buildEntry(done(), ctx);
  it("sin datos o con el arreglo vacío heredado: vacío con el límite por defecto", () => {
    for (const raw of [null, undefined, []]) expect(parseHistory(raw)).toEqual({ entries: [], limit: 200, issue: null });
  });
  it("ida y vuelta", () => {
    const raw = serializeHistory({ entries: [e], limit: 100 });
    expect(raw).toMatchObject({ schemaVersion: HISTORY_SCHEMA, limit: 100 });
    expect(parseHistory(raw)).toEqual({ entries: [e], limit: 100, issue: null });
  });
  it("datos que no son un objeto: dañado", () => {
    expect(parseHistory("x").issue).toBe("corrupt");
  });
  it("descarta entradas rotas, repara el límite inválido y avisa", () => {
    const r = parseHistory({ schemaVersion: 1, limit: -3, entries: [e, null, { id: 1 }, { ...e, id: "e1" }, { ...e, id: "otro", outcome: "rarisimo" }] });
    expect(r.entries.map((x) => x.id)).toEqual(["e1"]);
    expect(r.limit).toBe(200);
    expect(r.issue).toBe("repaired");
  });
  it("aplica el límite al cargar si el archivo traía de más", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...e, id: `x${i}` }));
    expect(parseHistory({ schemaVersion: 1, limit: 3, entries: many }).entries).toHaveLength(3);
  });
  it("versión futura: se lee y se marca para no sobrescribir", () => {
    expect(parseHistory({ schemaVersion: 7, limit: 50, entries: [e] }).issue).toBe("future");
  });
  it("no sale ninguna contraseña aunque la entrada la trajera", () => {
    const dirty = { ...e, password: "secreta", rules: { ...e.rules, password: "secreta" } } as unknown as HistoryEntry;
    expect(JSON.stringify(serializeHistory({ entries: [dirty], limit: 200 }))).not.toContain("secreta");
  });
});

describe("filterEntries", () => {
  const a = { ...buildEntry(done(), ctx), id: "a" };
  const b = {
    ...buildEntry(done({ cancelled: true }), { ...ctx, profile: { id: "x", name: "Mensual", modified: true }, settings: { ...ctx.settings, destination: "D:/otro" } }),
    id: "b",
  };
  it("sin filtros devuelve todo", () => {
    expect(filterEntries([a, b], { query: "", outcome: "all" })).toHaveLength(2);
  });
  it("filtra por resultado", () => {
    expect(filterEntries([a, b], { query: "", outcome: "cancelled" }).map((e) => e.id)).toEqual(["b"]);
  });
  it("busca por perfil, destino o archivo de salida sin distinguir mayúsculas ni acentos", () => {
    expect(filterEntries([a, b], { query: "MENSUAL", outcome: "all" }).map((e) => e.id)).toEqual(["b"]);
    expect(filterEntries([a, b], { query: "d:/otro", outcome: "all" }).map((e) => e.id)).toEqual(["b"]);
    expect(filterEntries([a, b], { query: "lote_002", outcome: "all" })).toHaveLength(2);
    expect(filterEntries([a, b], { query: "zzz", outcome: "all" })).toEqual([]);
  });
});

describe("corridas automáticas de la carpeta vigilada (spec G)", () => {
  it("la entrada lleva auto y sobrevive a guardar y leer; una manual no lo lleva", () => {
    const auto = buildEntry(done(), { ...ctx, auto: true });
    expect(auto.auto).toBe(true);
    expect(buildEntry(done(), ctx).auto).toBeUndefined();
    const back = parseHistory(serializeHistory({ entries: [auto], limit: DEFAULT_HISTORY_LIMIT })).entries[0];
    expect(back.auto).toBe(true);
    const odd = parseHistory({ entries: [{ ...auto, auto: "si" }], limit: 10 }).entries[0];
    expect(odd.auto).toBeUndefined();
  });
});
