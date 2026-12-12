// Menú nativo de WebView2 suprimido en el BUILD DE PRODUCCIÓN (spec 2 §4.3): fuera de campos de texto y de las zonas con menú propio el
// clic derecho no abre «Recargar / Inspeccionar». En desarrollo no se suprime, así que esto solo se puede comprobar con el binario release.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { page, RELEASE_EXE, resetApp, useApp } from "./harness.mjs";

const skip = fs.existsSync(RELEASE_EXE) ? false : `falta el build de producción (${RELEASE_EXE})`;
useApp({ exe: RELEASE_EXE });

/** Dispara un `contextmenu` real sobre el elemento y devuelve si algún manejador lo canceló (`defaultPrevented` al final del bubbling). */
const prevented = (selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  }, selector);

describe("menú nativo suprimido en producción", { skip }, () => {
  it("la barra lateral y el fondo no abren el menú del navegador; los campos de texto sí lo conservan", async () => {
    await resetApp();
    assert.ok(page.url().startsWith("http://tauri.localhost"), "es el build de producción");
    assert.equal(await prevented('[data-sidebar="sidebar"], [data-slot="sidebar"]'), true, "barra lateral");
    assert.equal(await prevented("main, body"), true, "fondo");
    await page.keyboard.press("Control+K");
    const field = '[cmdk-input], input[type="text"], input:not([type])';
    await page.locator(field).first().waitFor();
    assert.equal(await prevented(field), false, "un campo de texto conserva cortar/copiar/pegar");
  });
});
