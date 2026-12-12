import { describe, expect, it } from "vitest";
import type { Section } from "../LotGridSections";
import { buildVRows, cardWidthFor, columnsFor, flatCards, ordinalOfPath, rowOfPath, setSizeOf } from "./gridLayout";

const item = (n: string, order: number | null = 1) => ({ doc: { path: `C:/in/${n}`, name: n, size: 1, pages: 1, status: "ok" as const, modified: 0 }, order, range: null });
const lot = (n: number) => ({ n, docs: [], pages: 1, estBytes: 1, exceeds: false });
const sections = (...sizes: number[]): Section[] =>
  sizes.map((len, s) => ({ header: s === 0 && sizes.length > 1 && len < 0 ? { kind: "pending", count: 1 } : { kind: "lot", lot: lot(s + 1) }, items: Array.from({ length: Math.max(len, 0) }, (_, i) => item(`s${s}-${i}`)) }));

describe("columnsFor: las mismas columnas que auto-fill minmax(168px, 200px) con gap 16 y 24 px de relleno", () => {
  it.each([
    [320, 1],
    [372, 1],
    [399, 1],
    [400, 2],
    [583, 2],
    [584, 3],
    [1000, 5],
    [1920, 10],
  ])("ancho %i → %i columnas", (width, cols) => expect(columnsFor(width)).toBe(cols));

  it("nunca baja de 1 y cardWidth se queda entre 168 y 200", () => {
    expect(columnsFor(0)).toBe(1);
    for (const w of [320, 480, 700, 1000, 1500, 1920]) {
      const c = cardWidthFor(w, columnsFor(w));
      expect(c).toBeGreaterThanOrEqual(168);
      expect(c).toBeLessThanOrEqual(200);
    }
  });
});

describe("buildVRows", () => {
  it("un encabezado por lote y las tarjetas en filas de `cols` sin mezclar lotes", () => {
    const rows = buildVRows(sections(4, 1, 3), 3);
    expect(rows.map((r) => (r.kind === "header" ? "H" : r.items.length))).toEqual(["H", 3, 1, "H", 1, "H", 3]);
  });

  it("firstOrdinal y setSize cuentan encabezados y tarjetas", () => {
    const s = sections(4, 1, 3);
    const rows = buildVRows(s, 3);
    expect(setSizeOf(s)).toBe(3 + 8);
    const cards = rows.filter((r) => r.kind === "cards");
    expect(cards.map((r) => (r.kind === "cards" ? r.firstOrdinal : -1))).toEqual([1, 4, 6, 8]);
    expect(rows[0]).toMatchObject({ kind: "header", ordinal: 0 });
  });

  it("marca la última fila de cada lote y funciona con 0 documentos", () => {
    const rows = buildVRows(sections(4, 3), 3);
    expect(rows.filter((r) => r.kind === "cards").map((r) => (r.kind === "cards" ? r.last : null))).toEqual([false, true, true]);
    expect(buildVRows([], 3)).toEqual([]);
  });

  it("rowOfPath y ordinalOfPath ubican cada tarjeta", () => {
    const s = sections(4, 2);
    const rows = buildVRows(s, 3);
    const map = rowOfPath(rows);
    expect(map.get("C:/in/s0-0")).toBe(1);
    expect(map.get("C:/in/s0-3")).toBe(2);
    expect(map.get("C:/in/s1-1")).toBe(4);
    expect(ordinalOfPath(s).get("C:/in/s1-1")).toBe(8);
    expect(flatCards(s).map((c) => `${c.section}.${c.index}`)).toEqual(["0.0", "0.1", "0.2", "0.3", "1.0", "1.1"]);
  });

  it("recalcular con otras columnas no pierde ninguna tarjeta", () => {
    const s = sections(37, 11, 5);
    for (const cols of [1, 2, 3, 5, 8, 12]) {
      const n = buildVRows(s, cols).reduce((a, r) => a + (r.kind === "cards" ? r.items.length : 0), 0);
      expect(n).toBe(53);
    }
  });
});
