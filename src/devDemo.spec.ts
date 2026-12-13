// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { recutParts, recutsLot, autoRuns, buildDemoCatalog, failsLot, limitDocs, modeSettings, selectForMode, installDevDemo, naturalCmp, planDemo, sortDocs } from "./devDemo";
import type { DocInfo, PlanConfig } from "./types";

const cfg = (o: Partial<PlanConfig> = {}): PlanConfig => ({ maxPages: 10, maxBytes: null, slackPercent: 0, exceedsIgnoresSlack: true, ...o });
const doc = (name: string, pages: number | null, size = 100, status: DocInfo["status"] = "ok"): DocInfo => ({ path: name, name, size, pages, status, modified: 0 });

describe("planificador de la demostración", () => {
  it("respeta el límite de páginas y deja los no legibles como pendientes", () => {
    const plan = planDemo([doc("a", 6), doc("b", 5), doc("c", 4), doc("x", null, 1, "corrupt")], cfg());
    expect(plan.lots.map((l) => l.docs)).toEqual([[0], [1, 2]]);
    expect(plan.pending).toEqual([3]);
    expect(plan.stats.pages).toBe(15);
  });
  it("respeta el límite de peso con holgura y marca los que exceden", () => {
    const plan = planDemo([doc("a", 1, 60), doc("b", 1, 60), doc("c", 1, 500)], cfg({ maxPages: null, maxBytes: 100 }));
    expect(plan.lots.map((l) => [l.docs, l.exceeds])).toEqual([[[0], false], [[1], false], [[2], true]]);
  });
  it("ordena de forma natural y por tamaño", () => {
    expect(naturalCmp("f2.pdf", "f10.pdf")).toBeLessThan(0);
    const docs = [doc("f10", 1, 5), doc("f2", 1, 9)];
    expect(sortDocs(docs, "natural", false).map((d) => d.name)).toEqual(["f2", "f10"]);
    expect(sortDocs(docs, "size", true).map((d) => d.name)).toEqual(["f2", "f10"]);
  });
  it("el catálogo trae un cifrado, un dañado y un duplicado", () => {
    const c = buildDemoCatalog();
    expect(c.filter((e) => e.kind === "encrypted")).toHaveLength(1);
    expect(c.filter((e) => e.kind === "corrupt")).toHaveLength(1);
    expect(new Set(c.map((e) => e.key)).size).toBe(c.length - 1);
  });
});

describe("variantes de ?demo", () => {
  const all = buildDemoCatalog();
  it("éxito: solo documentos sanos, sin protegidos ni duplicados", () => {
    const sel = selectForMode("exito", all);
    expect(sel.every((e) => e.kind === "ok" && !e.info.readOnly)).toBe(true);
    expect(new Set(sel.map((e) => e.key)).size).toBe(sel.length);
  });
  it("dañado: un dañado y ningún protegido; avisos y resultado cargan todo", () => {
    const sel = selectForMode("danado", all);
    expect(sel.filter((e) => e.kind === "corrupt")).toHaveLength(1);
    expect(sel.some((e) => e.kind === "encrypted")).toBe(false);
    expect(selectForMode("avisos", all)).toHaveLength(all.length);
    expect(selectForMode("resultado", all)).toHaveLength(all.length);
  });
  it("?docs=N crea listas grandes o las acorta con documentos sanos", () => {
    expect(buildDemoCatalog(40)).toHaveLength(40);
    // ?dupes=N: los N primeros pares añadidos comparten contenido (clave), sin cambiar cuántos documentos hay.
    const withDupes = buildDemoCatalog(40, 5);
    expect(withDupes).toHaveLength(40);
    const keys = new Map<string, number>();
    for (const e of withDupes.slice(17)) keys.set(e.key, (keys.get(e.key) ?? 0) + 1);
    expect([...keys.values()].filter((n) => n === 2)).toHaveLength(5);
    expect(withDupes[18].info.size).toBe(withDupes[17].info.size);
    expect(buildDemoCatalog(40).slice(17).every((e) => e.kind === "ok")).toBe(true);
    const few = limitDocs(all, 3);
    expect(few).toHaveLength(3);
    expect(few.every((e) => e.kind === "ok" && !e.info.readOnly)).toBe(true);
    expect(limitDocs(all, 0)).toBe(all);
  });
  it("vacío-resultado solo deja protegido y dañado", () => {
    expect(selectForMode("vacio-resultado", all).map((e) => e.kind).sort()).toEqual(["corrupt", "encrypted"]);
  });
  it("qué variantes pulsan Unir y cuáles fallan", () => {
    expect(["exito", "avisos", "resultado", "danado", "fallo", "fallo-medio", "fallo-total", "cancelado"].every(autoRuns)).toBe(true);
    expect(["", "vacio", "vacio-resultado"].some(autoRuns)).toBe(false);
    expect([failsLot("fallo", 1), failsLot("fallo", 2), failsLot("fallo-total", 1), failsLot("exito", 3)]).toEqual([false, true, true, false]);
    expect([1, 2, 3, 4].map((n) => failsLot("fallo-medio", n))).toEqual([false, true, false, false]);
    expect(selectForMode("fallo-medio", all).every((e) => e.kind === "ok")).toBe(true);
    expect(modeSettings("fallo-medio")).toMatchObject({ maxPages: 20 });
    expect(modeSettings("exito")).toMatchObject({ maxPages: 20, originals: "copy" });
    expect(modeSettings("avisos")).toEqual({});
  });
});

describe("instalación", () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.unstubAllEnvs();
  });
  it("no se instala si ya existe el puente de Tauri", () => {
    const real = { invoke: vi.fn() };
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = real;
    expect(installDevDemo()).toBe(false);
    expect((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__).toBe(real);
  });
  it("no se instala bajo vitest", () => {
    expect(installDevDemo()).toBe(false);
    expect((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__).toBeUndefined();
  });
});

describe("variantes de re-corte por peso", () => {
  it("solo re-corta el lote 2 y solo si tiene dos documentos o más", () => {
    expect(recutsLot("recorte", 2, 3)).toBe(true);
    expect(recutsLot("recorte-aviso", 2, 2)).toBe(true);
    expect(recutsLot("recorte", 2, 1)).toBe(false);
    expect(recutsLot("recorte", 1, 3)).toBe(false);
    expect(recutsLot("exito", 2, 3)).toBe(false);
  });
  it("las variantes pulsan «Unir» solas, con límite de peso y re-corte activo", () => {
    expect(autoRuns("recorte")).toBe(true);
    expect(modeSettings("recorte")).toMatchObject({ maxBytes: 10 * 1024 * 1024, recutByWeight: true });
  });
  it("las partes suman las páginas del lote, la inicial pesa menos que el límite y la segunda lleva «b»", () => {
    const doc = (name: string, pages: number) => ({ name, path: `C:/in/${name}`, pages, startPage: 1, endPage: pages, size: 100, original: null });
    const parts = recutParts(2, [doc("a.pdf", 3), doc("b.pdf", 2), doc("c.pdf", 4)], "C:\\o", 10 * 1048576);
    expect(parts.map((p) => [p.n, p.part, p.pages, p.file])).toEqual([
      [2, 1, 5, "Lote_002_p5.pdf"],
      [2, 2, 4, "Lote_002b_p4.pdf"],
    ]);
    expect(parts.every((p) => p.bytes < 10 * 1048576 && p.recut?.parts === 2 && p.recut.limitBytes === 10 * 1048576)).toBe(true);
    expect(parts.map((p) => p.output)).toEqual(["C:\\o\\Lote_002_p5.pdf", "C:\\o\\Lote_002b_p4.pdf"]);
    expect(parts[0]!.recut?.head).toBe(true);
    expect(parts[1]!.recut?.head).toBe(false);
    expect(parts[0]!.docs?.map((d) => [d.startPage, d.endPage])).toEqual([[1, 3], [4, 5]]);
  });
});
