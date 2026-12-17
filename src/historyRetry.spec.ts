import { describe, expect, it } from "vitest";
import { buildEntry, parseHistory, serializeHistory, upsertEntry, type HistoryEntry } from "./history";
import { DEFAULT_SETTINGS, type Finished, type LotResult } from "./types";

const lot = (n: number, status: LotResult["status"]): LotResult => ({
  n,
  file: status === "sealed" ? `Lote_00${n}.pdf` : null,
  pages: 10,
  bytes: 1000,
  status,
  error: status === "failed" ? "El documento ya no está." : null,
  docs: [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 10, startPage: 1, endPage: 10, size: 10 }],
});
const finished = (results: LotResult[]): Finished => ({ results, cancelled: false, error: null });
const ctx = { id: "e1", startedAt: 1_700_000_000_000, durationMs: 4200, settings: { ...DEFAULT_SETTINGS, destination: "C:/out" }, profile: { id: null, name: null, modified: false }, leftOut: [] };

describe("historial: corridas reintentadas", () => {
  it("la entrada de una corrida sin reintentos no lleva `retries`", () => {
    expect("retries" in buildEntry(finished([lot(1, "sealed")]), ctx)).toBe(false);
    expect("retries" in buildEntry(finished([lot(1, "sealed")]), { ...ctx, retries: 0 })).toBe(false);
  });
  it("con reintentos guarda cuántos y el estado final por lote", () => {
    const e = buildEntry(finished([lot(1, "sealed"), lot(2, "sealed")]), { ...ctx, retries: 2 });
    expect(e.retries).toBe(2);
    expect(e.totals).toMatchObject({ lots: 2, sealed: 2, failed: 0 });
    expect(e.outcome).toBe("ok");
  });
  it("`retries` sobrevive a guardar y leer; un valor roto se descarta", () => {
    const e = buildEntry(finished([lot(1, "sealed")]), { ...ctx, retries: 3 });
    const back = parseHistory(serializeHistory({ entries: [e], limit: 200 }));
    expect(back.entries[0].retries).toBe(3);
    const broken = parseHistory({ schemaVersion: 1, limit: 200, entries: [{ ...e, retries: "mucho" }, { ...e, id: "e2", retries: -4 }] });
    expect(broken.entries.map((x) => x.retries)).toEqual([undefined, undefined]);
  });
});

describe("upsertEntry", () => {
  const entry = (id: string, retries = 0): HistoryEntry => buildEntry(finished([lot(1, "failed")]), { ...ctx, id, retries });
  it("reemplaza la entrada de la corrida en su sitio y no crea otra", () => {
    const list = [entry("c"), entry("b"), entry("a")];
    const out = upsertEntry(list, entry("b", 1), 200);
    expect(out.map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(out[1].retries).toBe(1);
    expect(list[1].retries).toBeUndefined();
  });
  it("si la entrada ya no está (borrada o recortada) se agrega como nueva, respetando el límite", () => {
    const out = upsertEntry([entry("b"), entry("a")], entry("z", 1), 2);
    expect(out.map((e) => e.id)).toEqual(["z", "b"]);
  });
});
