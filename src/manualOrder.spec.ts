import { describe, expect, it } from "vitest";
import { moveInOrder } from "./manualOrder";

const all = (...p: string[]) => new Set(p);

describe("moveInOrder (spec §5.2: orden manual)", () => {
  const order = ["a", "b", "c", "d"];

  it("sube y baja un documento una posición", () => {
    expect(moveInOrder(order, "c", -1, all(...order))).toEqual(["a", "c", "b", "d"]);
    expect(moveInOrder(order, "b", 1, all(...order))).toEqual(["a", "c", "b", "d"]);
  });

  it("en los extremos no hace nada y devuelve la misma lista", () => {
    expect(moveInOrder(order, "a", -1, all(...order))).toBe(order);
    expect(moveInOrder(order, "d", 1, all(...order))).toBe(order);
  });

  it("una ruta que no está no cambia nada", () => {
    expect(moveInOrder(order, "zzz", 1, all(...order))).toBe(order);
  });

  it("salta los pendientes: se intercambia con el vecino que sí va en los lotes y los pendientes no se mueven", () => {
    // «x» es pendiente (no está en los lotes): subir «c» lo coloca antes de «b», sin tocar a «x».
    const withPending = ["a", "x", "b", "c"];
    expect(moveInOrder(withPending, "b", -1, all("a", "b", "c"))).toEqual(["b", "x", "a", "c"]);
  });

  it("no modifica la lista original", () => {
    const copy = [...order];
    moveInOrder(order, "b", 1, all(...order));
    expect(order).toEqual(copy);
  });
});
