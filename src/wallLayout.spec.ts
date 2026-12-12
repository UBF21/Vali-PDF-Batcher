import { describe, expect, it } from "vitest";
import { MAX_TILE_H, MIN_TILE_H, wallLayout } from "./wallLayout";

const fits = (docs: number[], w: number, h: number) => {
  const l = wallLayout(docs, w, h);
  return { l, ok: l.blockW <= w && l.blockH <= h };
};

describe("wallLayout", () => {
  it("con pocos lotes y documentos los recuadros son grandes (hasta el tope) y caben", () => {
    const { l, ok } = fits([3, 3], 1000, 320);
    expect(ok).toBe(true);
    expect(l.tileH).toBe(MAX_TILE_H);
    expect(l.numbered).toBe(true);
  });
  it("un solo lote de un documento no desborda y sigue numerado", () => {
    const { l, ok } = fits([1], 700, 300);
    expect(ok).toBe(true);
    expect(l.columns).toHaveLength(1);
  });
  it("30 lotes caben en un ancho de ventana mediana y siguen numerados", () => {
    const { l, ok } = fits(Array(30).fill(1), 700, 300);
    expect(ok).toBe(true);
    expect(l.numbered).toBe(true);
  });
  it("500 documentos en un lote se reparten en sub-columnas y caben", () => {
    const { l, ok } = fits([500], 700, 280);
    expect(ok).toBe(true);
    expect(l.columns[0].subs).toBeGreaterThan(1);
    expect(l.tileH).toBeGreaterThanOrEqual(MIN_TILE_H);
  });
  it("500 documentos en 10 lotes y 500 lotes de un documento caben", () => {
    expect(fits(Array(10).fill(50), 760, 300).ok).toBe(true);
    const many = fits(Array(500).fill(1), 760, 300);
    expect(many.ok).toBe(true);
    expect(many.l.numbered).toBe(false);
  });
  it("más espacio nunca da recuadros más pequeños", () => {
    const small = wallLayout(Array(12).fill(6), 500, 220).tileH;
    const big = wallLayout(Array(12).fill(6), 1000, 420).tileH;
    expect(big).toBeGreaterThanOrEqual(small);
  });
  it("sin medir usa una referencia razonable y sin lotes no falla", () => {
    expect(wallLayout([2, 2], 0, 0).tileH).toBeGreaterThan(MIN_TILE_H);
    expect(wallLayout([], 400, 200).columns).toHaveLength(1);
  });
});
