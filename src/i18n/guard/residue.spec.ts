// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { allText, findSpanishResidue } from "./residue";

const mount = (html: string): HTMLElement => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};

describe("findSpanishResidue", () => {
  it("detecta texto español de interfaz y atributos de accesibilidad", () => {
    const root = mount('<button aria-label="Deshacer">Cancelar la operación</button>');
    const found = findSpanishResidue(root);
    expect(found.map((f) => f.text)).toEqual(expect.arrayContaining(["Cancelar la operación", "Deshacer"]));
  });

  it("no marca inglés ni los permitidos", () => {
    const root = mount('<p>Merge 3 batches</p><span title="Undo">Español</span><i>Factura enero.pdf</i>');
    expect(findSpanishResidue(root, [/\.pdf$/])).toEqual([]);
  });

  it("allText junta texto y atributos", () => {
    expect(allText(mount('<b title="Hola">Texto</b>'))).toContain("Hola");
  });
});
