import { describe, expect, it } from "vitest";
import { shouldVirtualize, VIRTUALIZE_AFTER, withKept } from "./virtualRows";

describe("shouldVirtualize", () => {
  it("las listas cortas se pintan enteras", () => {
    expect(shouldVirtualize(VIRTUALIZE_AFTER, true)).toBe(false);
    expect(shouldVirtualize(10, true)).toBe(false);
  });
  it("las largas se virtualizan, pero solo si hay una zona desplazable que medir", () => {
    expect(shouldVirtualize(VIRTUALIZE_AFTER + 1, true)).toBe(true);
    expect(shouldVirtualize(500, true)).toBe(true);
    expect(shouldVirtualize(500, false)).toBe(false);
  });
});

describe("withKept (la fila arrastrada no se desmonta)", () => {
  it("añade la fila que debe seguir pintada, en su sitio, si no estaba en la ventana", () => {
    expect(withKept([40, 41, 42], 3, 500)).toEqual([3, 40, 41, 42]);
    expect(withKept([40, 41, 42], 450, 500)).toEqual([40, 41, 42, 450]);
  });
  it("si ya está, no hay fila o no existe, deja la ventana como está", () => {
    const base = [4, 5, 6];
    expect(withKept(base, 5, 500)).toBe(base);
    expect(withKept(base, null, 500)).toBe(base);
    expect(withKept(base, 600, 500)).toBe(base);
    expect(withKept(base, -1, 500)).toBe(base);
  });
});
