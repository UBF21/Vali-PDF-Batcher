// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { shouldSuppress, suppressNativeContextMenu } from "./suppressNative";

afterEach(() => {
  document.body.innerHTML = "";
});

const rightClick = (el: Element) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

describe("suppressNativeContextMenu (spec 2 §4.3)", () => {
  it("en producción previene el menú nativo fuera de campos de texto y de zonas con menú propio", () => {
    document.body.innerHTML = `<aside id="barra">x</aside><input id="campo"><textarea id="nota"></textarea><div contenteditable="true" id="ed">t</div><div data-context-menu><span id="fila">f</span></div>`;
    const off = suppressNativeContextMenu(true);
    expect(rightClick(document.getElementById("barra")!).defaultPrevented).toBe(true);
    expect(rightClick(document.getElementById("campo")!).defaultPrevented).toBe(false);
    expect(rightClick(document.getElementById("nota")!).defaultPrevented).toBe(false);
    expect(rightClick(document.getElementById("ed")!).defaultPrevented).toBe(false);
    // Lo que está dentro de una zona con menú propio lo decide esa zona.
    expect(rightClick(document.getElementById("fila")!).defaultPrevented).toBe(false);
    off();
    expect(rightClick(document.getElementById("barra")!).defaultPrevented).toBe(false);
  });

  it("fuera de producción (desarrollo, pruebas) no se registra: se puede inspeccionar", () => {
    document.body.innerHTML = `<aside id="barra">x</aside>`;
    const off = suppressNativeContextMenu(false);
    expect(rightClick(document.getElementById("barra")!).defaultPrevented).toBe(false);
    off();
  });

  it("por defecto sigue a import.meta.env.PROD (en las pruebas es falso)", () => {
    document.body.innerHTML = `<aside id="barra">x</aside>`;
    const off = suppressNativeContextMenu();
    expect(rightClick(document.getElementById("barra")!).defaultPrevented).toBe(false);
    off();
  });

  it("shouldSuppress ignora destinos que no son elementos", () => {
    expect(shouldSuppress(null)).toBe(true);
    expect(shouldSuppress(document)).toBe(true);
  });
});
