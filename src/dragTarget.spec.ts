import { describe, expect, it } from "vitest";
import { beforeOf, dragSet, insertionAtY, insertionOf, lineTopAt, positionOf, remainingOf, startPosition, unitNames, unitsOf } from "./dragTarget";
import type { Row } from "./lots";
import type { DocInfo, Lot } from "./types";

const doc = (path: string, piece?: { from: number; to: number }): DocInfo => ({ path, name: path, size: 1, pages: 4, status: "ok", modified: 0, ...(piece ? { piece: { n: 1, total: 2, originalPages: 4, ...piece } } : {}) });
const lot = { n: 1 } as Lot;
const rows: Row[] = [
  { kind: "pendingHeader", count: 1 },
  { kind: "pending", doc: doc("p") },
  { kind: "cut", lot },
  { kind: "doc", doc: doc("a"), lot: 1 },
  { kind: "doc", doc: doc("b", { from: 1, to: 2 }), lot: 1 },
  { kind: "doc", doc: doc("b", { from: 3, to: 4 }), lot: 1 },
  { kind: "doc", doc: doc("c"), lot: 1 },
];
const units = unitsOf(rows);
/** Cada fila mide 40 px y están una tras otra desde 0. */
const geom = (i: number) => ({ top: i * 40, height: 40 });

describe("unidades del arrastre", () => {
  it("son las rutas de los documentos de lotes, una vez cada una (las piezas forman un bloque) y sin los pendientes", () => {
    expect(units).toEqual(["a", "b", "c"]);
  });

  it("el nombre de cada unidad: el del documento y, con piezas, el del archivo original (no el de una de sus partes)", () => {
    const named: Row[] = [
      { kind: "doc", doc: { ...doc("C:\\in\\a.pdf"), name: "a.pdf" }, lot: 1 },
      { kind: "doc", doc: { ...doc("C:\\in\\grande.pdf", { from: 1, to: 2 }), name: "grande_parte1.pdf" }, lot: 1 },
      { kind: "doc", doc: { ...doc("C:\\in\\grande.pdf", { from: 3, to: 4 }), name: "grande_parte2.pdf" }, lot: 2 },
    ];
    expect([...unitNames(named)]).toEqual([
      ["C:\\in\\a.pdf", "a.pdf"],
      ["C:\\in\\grande.pdf", "grande.pdf"],
    ]);
  });

  it("arrastrar una fila seleccionada mueve toda la selección, en el orden de la lista; una no seleccionada, solo ella", () => {
    expect(dragSet("c", new Set(["c", "a"]), units)).toEqual(["a", "c"]);
    expect(dragSet("b", new Set(["c", "a"]), units)).toEqual(["b"]);
    expect(dragSet("a", new Set(["a"]), units)).toEqual(["a"]);
    expect(dragSet("a", undefined, units)).toEqual(["a"]);
  });

  it("la posición del bloque entre las restantes y delante de quién cae", () => {
    expect(remainingOf(units, ["b"])).toEqual(["a", "c"]);
    expect(positionOf(units, ["b"], 0)).toBe(0);
    expect(positionOf(units, ["b"], 3)).toBe(2);
    expect(startPosition(units, ["b"])).toBe(1);
    expect(beforeOf(["a", "c"], 1)).toBe("c");
    expect(beforeOf(["a", "c"], 2)).toBeNull();
    expect(insertionOf(units, "c")).toBe(2);
    expect(insertionOf(units, null)).toBe(3);
  });
});

describe("destino por posición lógica", () => {
  it("el lugar de inserción es delante de la primera fila cuya mitad queda por debajo del puntero", () => {
    expect(insertionAtY(rows, geom, 3 * 40 + 5, units)).toBe(0);
    expect(insertionAtY(rows, geom, 3 * 40 + 30, units)).toBe(1);
    expect(insertionAtY(rows, geom, 99999, units)).toBe(3);
    expect(insertionAtY(rows, geom, -20, units)).toBe(0);
  });

  it("con piezas no se cae a mitad de un documento: se ajusta al borde de su bloque más cercano", () => {
    // «b» ocupa las filas 4 y 5 (de 160 a 240 px): su mitad está en 200.
    expect(insertionAtY(rows, geom, 4 * 40 + 30, units)).toBe(1);
    expect(insertionAtY(rows, geom, 5 * 40 + 5, units)).toBe(2);
    expect(insertionAtY(rows, geom, 5 * 40 + 35, units)).toBe(2);
  });

  it("la línea de inserción va arriba de la fila de la unidad o, al final, debajo de la última", () => {
    expect(lineTopAt(rows, geom, units, 0)).toBe(3 * 40);
    expect(lineTopAt(rows, geom, units, 1)).toBe(4 * 40);
    expect(lineTopAt(rows, geom, units, 3)).toBe(7 * 40);
    expect(lineTopAt(rows, () => null, units, 0)).toBeNull();
  });
});
