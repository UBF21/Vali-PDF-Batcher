import { describe, expect, it } from "vitest";
import { flatIndexOf, nextFocusIndex, posOfFlat, type GridLayout } from "./gridKeys";

// Lote 0: 7 tarjetas; lote 1: 2; lote 2: 5. Con 3 columnas: 3+3+1, 2, 3+2.
const g = (cols: number, sizes = [7, 2, 5], pageRows = 3): GridLayout => ({ sizes, cols, pageRows });
const at = (layout: GridLayout, section: number, index: number, key: string) => {
  const to = nextFocusIndex(key, { section, index }, layout);
  return to === null ? null : posOfFlat(layout, to);
};

describe("posición plana", () => {
  it("flatIndexOf y posOfFlat son inversas", () => {
    const layout = g(3);
    for (let i = 0; i < 14; i++) expect(flatIndexOf(layout, posOfFlat(layout, i))).toBe(i);
  });
});

describe("navegación 2D de la rejilla (spec 3 §2.3)", () => {
  it("→ y ← pasan a la tarjeta siguiente y anterior; al final de un lote cruzan al vecino", () => {
    expect(at(g(3), 0, 2, "ArrowRight")).toEqual({ section: 0, index: 3 });
    expect(at(g(3), 0, 6, "ArrowRight")).toEqual({ section: 1, index: 0 });
    expect(at(g(3), 1, 0, "ArrowLeft")).toEqual({ section: 0, index: 6 });
    expect(at(g(3), 0, 0, "ArrowLeft")).toBeNull();
    expect(at(g(3), 2, 4, "ArrowRight")).toBeNull();
  });

  it("↓ y ↑ saltan una fila de tarjetas en la misma columna", () => {
    expect(at(g(3), 0, 1, "ArrowDown")).toEqual({ section: 0, index: 4 });
    expect(at(g(3), 0, 4, "ArrowUp")).toEqual({ section: 0, index: 1 });
  });

  it("↓ en una fila con menos tarjetas cae en la última de la fila siguiente", () => {
    // Lote 2: filas [0 1 2] y [3 4]; desde la columna 2 de la fila 0 se baja a la última (índice 4).
    expect(at(g(3), 2, 2, "ArrowDown")).toEqual({ section: 2, index: 4 });
  });

  it("↓ desde la última fila cruza al lote vecino conservando la columna cuando se puede", () => {
    expect(at(g(3), 0, 6, "ArrowDown")).toEqual({ section: 1, index: 0 });
    expect(at(g(3), 0, 4, "ArrowDown")).toEqual({ section: 0, index: 6 });
    expect(at(g(3), 0, 5, "ArrowDown")).toEqual({ section: 0, index: 6 });
    expect(at(g(3), 0, 6, "ArrowDown")).toEqual({ section: 1, index: 0 });
    // Columna 2 en un lote de 2 tarjetas: la última.
    expect(at(g(3, [3, 2]), 0, 2, "ArrowDown")).toEqual({ section: 1, index: 1 });
  });

  it("↑ desde la primera fila entra por la última fila del lote anterior, misma columna", () => {
    expect(at(g(3), 1, 1, "ArrowUp")).toEqual({ section: 0, index: 6 });
    expect(at(g(3, [9, 2]), 1, 1, "ArrowUp")).toEqual({ section: 0, index: 7 });
    expect(at(g(3), 2, 0, "ArrowUp")).toEqual({ section: 1, index: 0 });
    expect(at(g(3), 0, 1, "ArrowUp")).toBeNull();
  });

  it("↓ y ↑ no se atascan con lotes vacíos entre medias", () => {
    expect(at(g(3, [2, 0, 2]), 0, 1, "ArrowDown")).toEqual({ section: 2, index: 1 });
    expect(at(g(3, [2, 0, 2]), 2, 0, "ArrowUp")).toEqual({ section: 0, index: 0 });
  });

  it("Inicio y Fin van a la primera y la última tarjeta de todo el listado", () => {
    expect(at(g(3), 1, 1, "Home")).toEqual({ section: 0, index: 0 });
    expect(at(g(3), 1, 1, "End")).toEqual({ section: 2, index: 4 });
    expect(at(g(3), 0, 0, "Home")).toBeNull();
    expect(at(g(3), 2, 4, "End")).toBeNull();
  });

  it("RePág y AvPág saltan las filas visibles menos una", () => {
    const layout = g(2, [20], 4); // 10 filas de 2; se ven 4 → salta 3
    expect(at(layout, 0, 0, "PageDown")).toEqual({ section: 0, index: 6 });
    expect(at(layout, 0, 7, "PageUp")).toEqual({ section: 0, index: 1 });
    expect(at(layout, 0, 18, "PageDown")).toBeNull();
  });

  it("con una sola columna ↓/↑ equivalen a →/←", () => {
    expect(at(g(1, [3, 2]), 0, 1, "ArrowDown")).toEqual({ section: 0, index: 2 });
    expect(at(g(1, [3, 2]), 0, 2, "ArrowDown")).toEqual({ section: 1, index: 0 });
  });

  it("con más columnas que tarjetas todo es una sola fila", () => {
    expect(at(g(9, [3]), 0, 1, "ArrowDown")).toBeNull();
    expect(at(g(9, [3]), 0, 1, "ArrowRight")).toEqual({ section: 0, index: 2 });
  });

  it("una tecla desconocida no mueve", () => {
    expect(at(g(3), 0, 1, "x")).toBeNull();
  });
});
