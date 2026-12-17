// Prueba pura (sin app ni puerto CDP): node --test e2e/touch-measure.check.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { effectiveSize, findViolations, formatReport, INTERACTIVE, WHITELIST } from "./touch-measure.mjs";

const rec = (box, after = { w: 0, h: 0 }, extra = {}) => ({ name: "x", selector: "button", box, after, whitelisted: false, ...extra });

describe("medición del objetivo táctil", () => {
  it("toma el mayor entre la caja visible y la del ::after por dimensión", () => {
    assert.deepEqual(effectiveSize({ w: 24, h: 24 }, { w: 40, h: 40 }), { w: 40, h: 40 });
    assert.deepEqual(effectiveSize({ w: 100, h: 24 }, { w: 40, h: 40 }), { w: 100, h: 40 });
    assert.deepEqual(effectiveSize({ w: 10, h: 10 }, undefined), { w: 10, h: 10 });
  });
  it("40 exactos cumplen y 39 no; basta una dimensión corta", () => {
    assert.equal(findViolations([rec({ w: 40, h: 40 })]).length, 0);
    assert.equal(findViolations([rec({ w: 39, h: 40 })]).length, 1);
    assert.equal(findViolations([rec({ w: 80, h: 36 })]).length, 1);
  });
  it("el área de impacto salva un control pequeño", () => {
    assert.equal(findViolations([rec({ w: 24, h: 24 }, { w: 40, h: 40 })]).length, 0);
    assert.equal(findViolations([rec({ w: 24, h: 24 }, { w: 40, h: 30 })]).length, 1);
  });
  it("mide cada rol interactivo, las asas de arrastre y todo lo que se alcanza con el tabulador", () => {
    const sel = INTERACTIVE.split(/,\s*/);
    for (const role of ["button", "link", "checkbox", "switch", "combobox", "menuitem", "tab", "option", "radio", "slider", "spinbutton", "treeitem"]) {
      assert.ok(sel.includes(`[role=${role}]`), `falta [role=${role}]`);
    }
    for (const s of ["button", "a[href]", "input", "select", "textarea", "summary", "[data-drag-handle]", '[tabindex="0"]']) assert.ok(sel.includes(s), `falta ${s}`);
  });
  it("la lista blanca es cerrada: la de la spec más los textos que solo se enfocan para leer su consejo", () => {
    assert.deepEqual(WHITELIST.split(/,\s*/), ['[data-hit="inline"]', '[data-slot="scroll-area-scrollbar"]', '[data-slot="resizable-handle"]', "[data-panel-resize-handle-id]", '[data-hit="tip"]']);
  });
  it("la lista blanca no cuenta", () => {
    assert.equal(findViolations([rec({ w: 10, h: 10 }, undefined, { whitelisted: true })]).length, 0);
  });
  it("el informe lista nombre accesible y selector", () => {
    const text = formatReport("1200×780 claro · plan", [rec({ w: 24, h: 24 }, undefined, { name: "Quitar", selector: "div > button.h-6" })]);
    assert.match(text, /1 incumplimiento/);
    assert.match(text, /«Quitar» div > button\.h-6/);
    assert.match(formatReport("ok", []), /0 incumplimientos/);
  });
});
