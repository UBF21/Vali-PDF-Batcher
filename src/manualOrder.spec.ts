import { describe, expect, it } from "vitest";
import { moveBlock, moveInOrder, moveToLot, rankKey, rankOrder } from "./manualOrder";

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

describe("moveToLot (menú «Mover a otro lote»)", () => {
  const order = ["a", "b", "c", "d", "e", "f"];
  const lots = [["a", "b"], ["c", "d"], ["e", "f"]];

  it("a un lote anterior: como último de ese lote", () => {
    expect(moveToLot(order, ["e"], 1, lots)).toEqual(["a", "b", "e", "c", "d", "f"]);
  });
  it("a un lote posterior: como primero de ese lote", () => {
    expect(moveToLot(order, ["a"], 3, lots)).toEqual(["b", "c", "d", "a", "e", "f"]);
  });
  it("al lote siguiente inmediato: como primero de él", () => {
    expect(moveToLot(order, ["b"], 2, lots)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(moveToLot(order, ["a"], 2, lots)).toEqual(["b", "a", "c", "d", "e", "f"]);
  });
  it("varios documentos conservan su orden relativo", () => {
    expect(moveToLot(order, ["f", "e"], 1, lots)).toEqual(["a", "b", "e", "f", "c", "d"]);
    expect(moveToLot(order, ["a", "c"], 3, lots)).toEqual(["b", "d", "a", "c", "e", "f"]);
  });
  it("los pendientes quedan donde estaban", () => {
    const withPending = ["p", "a", "b", "q", "c", "d"];
    expect(moveToLot(withPending, ["d"], 1, [["a", "b"], ["c", "d"]])).toEqual(["p", "a", "b", "d", "q", "c"]);
  });
  it("el mismo lote, un lote inexistente o una ruta que no está devuelven la misma lista", () => {
    expect(moveToLot(order, ["a"], 1, lots)).toBe(order);
    expect(moveToLot(order, ["a"], 9, lots)).toBe(order);
    expect(moveToLot(order, ["zzz"], 2, lots)).toBe(order);
    expect(moveToLot(order, [], 2, lots)).toBe(order);
  });
  it("con un destino que se queda vacío, entra tras el lote anterior", () => {
    // El lote 2 solo tiene a «b», que también se mueve: queda vacío y entra tras el lote 1 sin lo movido (no queda nada: al principio).
    expect(moveToLot(["a", "b", "c"], ["a", "b"], 2, [["a"], ["b"], ["c"]])).toEqual(["a", "b", "c"]);
    expect(moveToLot(["x", "a", "b", "c"], ["c", "b"], 2, [["x", "a"], ["b"], ["c"]])).toEqual(["x", "a", "b", "c"]);
  });
  it("propiedad: siempre es una permutación (mismo multiconjunto) y no toca lo que no se mueve de orden relativo", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 200; i++) {
      const n = 2 + Math.floor(rnd() * 12);
      const all = Array.from({ length: n }, (_, k) => `d${k}`);
      const cut = Math.max(1, Math.floor(rnd() * 4));
      const ls: string[][] = [];
      for (let k = 0; k < n; k += cut) ls.push(all.slice(k, k + cut));
      const moved = all.filter(() => rnd() < 0.3);
      const out = moveToLot(all, moved, 1 + Math.floor(rnd() * ls.length), ls);
      expect([...out].sort()).toEqual([...all].sort());
      const rest = (l: string[]) => l.filter((p) => !moved.includes(p));
      expect(rest(out)).toEqual(rest(all));
    }
  });
});

describe("moveBlock (arrastre de filas)", () => {
  const order = ["a", "b", "c", "d", "e"];
  const every = new Set(order);

  it("mueve una fila a cualquier posición (antes del índice indicado)", () => {
    expect(moveBlock(order, ["e"], 1, every)).toEqual(["a", "e", "b", "c", "d"]);
    expect(moveBlock(order, ["a"], 4, every)).toEqual(["b", "c", "d", "a", "e"]);
    expect(moveBlock(order, ["b"], 5, every)).toEqual(["a", "c", "d", "e", "b"]);
    expect(moveBlock(order, ["d"], 0, every)).toEqual(["d", "a", "b", "c", "e"]);
  });

  it("la selección múltiple se mueve como bloque y conserva su orden relativo (no el de la petición)", () => {
    expect(moveBlock(order, ["d", "b"], 5, every)).toEqual(["a", "c", "e", "b", "d"]);
    expect(moveBlock(order, ["c", "e"], 1, every)).toEqual(["a", "c", "e", "b", "d"]);
  });

  it("soltar sobre sí mismo devuelve la misma lista", () => {
    expect(moveBlock(order, ["c"], 2, every)).toBe(order);
    expect(moveBlock(order, ["c"], 3, every)).toBe(order);
    expect(moveBlock(order, ["b", "c"], 2, every)).toBe(order);
  });

  it("los pendientes y las rutas desconocidas no se mueven; el índice se acota", () => {
    const movable = new Set(["a", "c", "e"]);
    expect(moveBlock(order, ["b"], 0, movable)).toBe(order);
    expect(moveBlock(order, ["zzz"], 0, every)).toBe(order);
    expect(moveBlock(order, ["e", "b"], 0, movable)).toEqual(["e", "a", "b", "c", "d"]);
    expect(moveBlock(order, ["a"], 99, every)).toEqual(["b", "c", "d", "e", "a"]);
    expect(moveBlock(order, ["e"], -7, every)).toEqual(["e", "a", "b", "c", "d"]);
  });

  it("no modifica la lista de entrada", () => {
    const copy = [...order];
    moveBlock(order, ["e"], 0, every);
    expect(order).toEqual(copy);
  });
});

describe("rankOrder (orden recordado)", () => {
  it("los conocidos van por su rank y los nuevos al final, en orden natural", () => {
    const ranks = { [rankKey("C:\\in\\B.pdf")]: 0, [rankKey("C:/in/a.pdf")]: 1 };
    expect(rankOrder(["C:/in/a.pdf", "C:/in/n1.pdf", "C:/in/b.pdf", "C:/in/n2.pdf"], ranks)).toEqual(["C:/in/b.pdf", "C:/in/a.pdf", "C:/in/n1.pdf", "C:/in/n2.pdf"]);
  });

  it("los nuevos van en orden natural: n2 antes que n10", () => {
    const ranks = { [rankKey("C:/in/a.pdf")]: 0 };
    expect(rankOrder(["C:/in/n10.pdf", "C:/in/a.pdf", "C:/in/n2.pdf", "C:/in/n1.pdf"], ranks)).toEqual(["C:/in/a.pdf", "C:/in/n1.pdf", "C:/in/n2.pdf", "C:/in/n10.pdf"]);
  });

  it("sin ninguno conocido devuelve la misma lista; los empates conservan el orden de llegada", () => {
    const paths = ["x", "y"];
    expect(rankOrder(paths, { z: 0 })).toBe(paths);
    expect(rankOrder(["q", "p"], { p: 3, q: 3 })).toEqual(["q", "p"]);
  });
});
