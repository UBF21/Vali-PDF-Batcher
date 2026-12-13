// Menú contextual (spec 2 §5.3): clic derecho, tecla Menú y Mayús+F10 sobre documentos, pendientes, lotes y miniaturas, con facturas reales.
// Contraseña de prueba inventada (TEST_PASSWORD): nunca una real. «Abrir PDF» y «Mostrar» llaman al plugin desde el motor; en el binario de depuración quedan anotadas en un registro y no abren nada.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { clearOpenerLog, copyReal, corpusPdfs, drop, openerCalls, page, qpdf, resetApp, shot, sleep, TEST_PASSWORD, useApp, waitFor, WORK } from "./harness.mjs";
import { manyReal, names, skip } from "./miniaturas-comun.mjs";

useApp();

const menu = () => page.getByRole("menu").first();
const item = (name) => page.getByRole("menuitem", { name });
const rowOf = (name) => page.locator("[data-row]").filter({ has: page.getByText(name, { exact: true }) }).first();
const order = () => page.evaluate(() => Array.from(document.querySelectorAll("[data-row]")).map((r) => r.dataset.path.split(/[\\/]/).pop()));
const focusedName = () => page.evaluate(() => document.activeElement?.dataset?.path?.split(/[\\/]/).pop() ?? null);
/** Registra lo que la aplicación copia al portapapeles (el permiso real de lectura no está disponible por CDP). */
const spyClipboard = () =>
  page.evaluate(() => {
    window.__copied = [];
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (t) => void window.__copied.push(t) });
  });
const copied = () => page.evaluate(() => window.__copied ?? []);

async function load(n, settings = {}) {
  await resetApp(settings);
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).first().waitFor();
  await page.getByRole("button", { name: /^Unir/ }).waitFor();
  return files;
}
/** Pulsa hasta que el foco del menú esté en la entrada con ese texto (el menú de Radix se recorre con las flechas). */
async function arrowTo(text) {
  for (let i = 0; i < 20; i++) {
    const on = await page.evaluate(() => document.activeElement?.textContent ?? "");
    if (on.startsWith(text)) return;
    await page.keyboard.press("ArrowDown");
    await sleep(60);
  }
  throw new Error(`No se llegó a «${text}» con las flechas; foco: ${await page.evaluate(() => document.activeElement?.textContent)}`);
}

describe("menú contextual con documentos reales (spec 2)", { skip }, () => {
  it("clic derecho en la 2.ª fila ofrece Abrir, Mostrar, Copiar y Quitar; Esc devuelve el foco a la fila", async () => {
    const files = await load(6);
    const [, b] = names(files);
    clearOpenerLog();
    await rowOf(b).click({ button: "right", position: { x: 30, y: 10 } });
    await menu().waitFor();
    for (const n of ["Abrir PDF", "Mostrar en el Explorador", "Copiar ruta", "Copiar nombre", "Quitar de la lista"]) await item(n).waitFor();
    await shot("171-menu-contextual-fila");
    await page.keyboard.press("Escape");
    await menu().waitFor({ state: "detached" });
    await waitFor(async () => (await focusedName()) === b, "el foco vuelve a la fila");
    // «Abrir PDF» y «Mostrar» llaman al plugin con la ruta del archivo (registro de pruebas: no se abre nada).
    await rowOf(b).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Abrir PDF").click();
    await rowOf(b).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Mostrar en el Explorador").click();
    await waitFor(async () => openerCalls().length >= 2, "las dos llamadas al plugin");
    const calls = openerCalls();
    const norm = (p) => path.normalize(p).toLowerCase();
    assert.equal(calls[0].action, "open");
    assert.equal(norm(calls[0].path), norm(files[1]));
    assert.equal(calls[1].action, "reveal");
    assert.equal(norm(calls[1].path), norm(files[1]));
  });

  it("«Copiar ruta» y «Copiar nombre» llevan el texto exacto al portapapeles y avisan", async () => {
    const files = await load(3);
    await spyClipboard();
    await rowOf(path.basename(files[0])).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Copiar ruta").click();
    await page.getByText("Ruta copiada").waitFor();
    await rowOf(path.basename(files[0])).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Copiar nombre").click();
    assert.deepEqual(await copied(), [files[0], path.basename(files[0])]);
  });

  it("con el teclado: Mayús+F10 y la tecla Menú abren el menú de la fila enfocada y Intro ejecuta la entrada", async () => {
    const files = await load(4);
    await spyClipboard();
    const [, b, c] = names(files);
    await rowOf(b).focus();
    await page.keyboard.press("Shift+F10");
    await menu().waitFor();
    await arrowTo("Copiar ruta");
    await page.keyboard.press("Enter");
    await menu().waitFor({ state: "detached" });
    await waitFor(async () => (await focusedName()) === b, "el foco vuelve a la fila tras elegir");
    await rowOf(c).focus();
    await page.keyboard.press("ContextMenu");
    await menu().waitFor();
    await arrowTo("Copiar nombre");
    await page.keyboard.press("Enter");
    await waitFor(async () => (await copied()).length === 2, "dos copias");
    assert.deepEqual(await copied(), [files[1], c]);
  });

  it("«Quitar de la lista» quita la fila, avisa con su nombre y «Deshacer» la devuelve a su posición", async () => {
    const files = await load(5);
    const before = await order();
    const target = names(files)[2];
    await rowOf(target).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Quitar de la lista").click();
    await rowOf(target).waitFor({ state: "detached" });
    await page.getByText(`Se quitó «${target}» de la lista.`).waitFor();
    await page.getByRole("button", { name: "Deshacer" }).click();
    await rowOf(target).waitFor();
    assert.deepEqual(await order(), before, "misma lista, mismo orden");
  });

  it("con orden «Manual» y límite bajo, «Mover a otro lote» deja el documento en otro lote con un aviso; sin él, «Mover» sale deshabilitada", async () => {
    const files = await load(6);
    await rowOf(names(files)[0]).click({ button: "right", position: { x: 30, y: 10 } });
    const off = item(/requiere orden manual/);
    await off.waitFor();
    assert.equal(await off.getAttribute("aria-disabled"), "true");
    await page.keyboard.press("Escape");
    await resetApp({ order: "manual", maxPages: 2 });
    const again = copyReal(6);
    await drop(again);
    for (const f of names(again)) await page.getByText(f, { exact: true }).first().waitFor();
    // Igual que `load`: se espera al análisis completo; el plan se recalcula (150 ms) tras cada tanda y el menú no debe abrirse sobre uno provisional.
    await waitFor(async () => (await page.getByRole("button", { name: /^Unir/ }).isEnabled()) === true, "el botón Unir queda habilitado");
    await waitFor(async () => (await page.locator("[data-lot-cut]").count()) >= 2, "al menos dos lotes con 2 páginas por lote");
    await rowOf(names(again)[0]).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Subir").waitFor();
    await item("Mover a otro lote").hover();
    await item("Al lote siguiente").click();
    await page.getByText(/(Movido al lote 2\.|junto al lote 2)/).waitFor();
  });

  it("con 3 marcados, el clic derecho en uno de ellos ofrece quitar los 3; en uno sin marcar, solo el suyo", async () => {
    const files = await load(5);
    const [a, b, c, d] = names(files);
    for (const n of [a, b, c]) await page.getByRole("checkbox", { name: `Seleccionar ${n}` }).click();
    await rowOf(b).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Quitar 3 seleccionados de la lista").waitFor();
    assert.equal(await item("Abrir PDF").count(), 0, "el menú del conjunto no ofrece lo de un solo documento");
    await page.keyboard.press("Escape");
    await rowOf(d).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Abrir PDF").waitFor();
    assert.equal(await item(/Quitar 3 seleccionados/).count(), 0);
    await page.keyboard.press("Escape");
    await rowOf(b).click({ button: "right", position: { x: 30, y: 10 } });
    await item("Quitar 3 seleccionados de la lista").click();
    await rowOf(a).waitFor({ state: "detached" });
    await rowOf(c).waitFor({ state: "detached" });
    await page.getByText("Se quitaron 3 documentos de la lista.").waitFor();
  });

  it("el chip de un lote copia la lista; quitar más de 10 documentos pide confirmación y Conservar no quita nada", async () => {
    const files = manyReal(12);
    await resetApp();
    await spyClipboard();
    await drop(files);
    for (const f of names(files)) await page.getByText(f, { exact: true }).first().waitFor();
    await page.getByRole("button", { name: /^Unir/ }).waitFor();
    await page.locator("[data-lot-cut]").first().click({ button: "right" });
    await item("Copiar la lista de documentos").click();
    assert.deepEqual((await copied())[0].split("\n"), names(files));
    await page.locator("[data-lot-cut]").first().click({ button: "right" });
    await shot("172-menu-contextual-lote");
    await item(/Quitar los 12 documentos/).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText("¿Quitar 12 documentos del lote 1?").waitFor();
    await dialog.getByRole("button", { name: "Conservar" }).click();
    assert.equal((await order()).length, 12);
    await page.locator("[data-lot-cut]").first().click({ button: "right" });
    await item(/Quitar los 12 documentos/).click();
    await dialog.getByRole("button", { name: "Quitar de la lista" }).click();
    await waitFor(async () => (await order()).length === 0, "la lista queda vacía");
    await page.getByRole("button", { name: "Deshacer" }).click();
    await waitFor(async () => (await order()).length === 12, "Deshacer devuelve los 12");
    assert.deepEqual(await order(), names(files));
  });

  it("un PDF protegido (cifrado de prueba) ofrece «Introducir contraseña…» y deja el foco en su campo; el encabezado de pendientes también", async () => {
    await resetApp();
    const dir = path.join(WORK, "menu-protegido");
    fs.mkdirSync(dir, { recursive: true });
    const plain = path.join(dir, "tmp.pdf");
    fs.copyFileSync(corpusPdfs()[0], plain);
    const locked = path.join(dir, "protegida.pdf");
    qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
    fs.rmSync(plain);
    const ok = path.join(dir, "normal.pdf");
    fs.copyFileSync(corpusPdfs()[1], ok);
    await drop([ok, locked]);
    await page.getByText("protegida.pdf", { exact: true }).waitFor();
    await rowOf("protegida.pdf").click({ button: "right", position: { x: 30, y: 10 } });
    await item("Introducir contraseña…").click();
    await waitFor(() => page.evaluate(() => document.activeElement?.dataset?.passwordFor?.endsWith("protegida.pdf")), "el foco está en el campo de contraseña");
    await page.locator("[data-pending-header]").click({ button: "right" });
    await item("Probar una contraseña en todos…").click();
    await waitFor(() => page.evaluate(() => document.activeElement?.id === "common-password"), "el foco está en la contraseña común");
  });

  it("en la vista Miniaturas la tarjeta ofrece el mismo menú (ratón y teclado)", async () => {
    const files = await load(4, { view: "thumbs" });
    const [a] = names(files);
    const card = page.locator("[data-testid='lot-grid'] [data-row]").filter({ has: page.getByText(a, { exact: true }) }).first();
    await card.click({ button: "right", position: { x: 20, y: 20 } });
    for (const n of ["Abrir PDF", "Copiar ruta", "Quitar de la lista"]) await item(n).waitFor();
    await page.keyboard.press("Escape");
    await waitFor(async () => (await focusedName()) === a, "el foco vuelve a la tarjeta");
    await page.keyboard.press("Shift+F10");
    await menu().waitFor();
    await page.keyboard.press("Escape");
  });

  it("el archivo generado del resultado ofrece abrir, mostrar y copiar su ruta", async () => {
    const files = await load(3);
    const dest = path.join(WORK, "destino-menu");
    await resetApp({ destination: dest });
    await drop(files);
    await page.getByRole("button", { name: /^Unir/ }).waitFor();
    await page.getByRole("button", { name: /^Unir/ }).click();
    await page.getByRole("heading", { name: "Todo unido correctamente" }).waitFor({ timeout: 90000 });
    const lot = page.getByRole("list", { name: "Lotes generados" }).locator("li").first();
    await lot.click({ button: "right" });
    for (const n of ["Abrir PDF", "Mostrar en el Explorador", "Copiar ruta", "Copiar nombre"]) await item(n).waitFor();
    assert.equal(await item("Quitar de la lista").count(), 0);
    await page.keyboard.press("Escape");
  });
});

describe("500 documentos virtualizados (spec 2, caso 11)", { skip }, () => {
  it("el clic derecho en una fila de la mitad abre el menú en menos de 100 ms y Esc devuelve el foco a esa fila", async () => {
    const files = manyReal(500);
    await resetApp();
    await drop(files);
    await page.getByText(names(files)[0], { exact: true }).first().waitFor({ timeout: 120000 });
    await page.locator("[data-row-list][data-virtual]").waitFor({ timeout: 180000 });
    // Lleva la fila 250 a la vista.
    await page.evaluate(() => {
      const vp = document.querySelector('[data-slot="scroll-area-viewport"]:has([data-row-list])');
      vp.scrollTop = 250 * 52;
    });
    await sleep(600);
    const mid = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll("[data-row-list] [data-row]"));
      return rows[Math.floor(rows.length / 2)].dataset.path;
    });
    const ms = await page.evaluate(async (p) => {
      const row = Array.from(document.querySelectorAll("[data-row]")).find((r) => r.dataset.path === p);
      const t0 = performance.now();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: row.getBoundingClientRect().top + 10 }));
      while (!document.querySelector("[role=menu]")) await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    }, mid);
    assert.ok(ms < 100, `el menú abre en ${ms.toFixed(0)} ms`);
    await page.keyboard.press("Escape");
    await menu().waitFor({ state: "detached" });
    await waitFor(async () => (await page.evaluate(() => document.activeElement?.dataset?.path)) === mid, "el foco vuelve a la fila de la mitad");
  });
});
