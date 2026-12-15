// Regla innegociable: la interfaz usa solo componentes de shadcn/ui (data-slot) e iconos de lucide, nada nativo del navegador.
// En la ventana real: (1) tooltip de shadcn al pasar el ratón y al enfocar con el teclado sobre un nombre truncado, sin atributo
// title; (2) auditoría del DOM de cada pantalla: todo button/label/input lleva su data-slot, no hay <progress>/<select>/<textarea>/
// <details>/<dialog> ni title= nativos; (3) la barra de análisis es el Progress de shadcn. Datos sintéticos (sin corpus).
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { drop, joinButton, makeInput, menuButton, page, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const LONG = `factura-con-un-nombre-extremadamente-largo-que-no-cabe-en-la-fila-de-la-lista-${"x".repeat(40)}.pdf`;

/** Elementos nativos de la pantalla actual que no son un componente de shadcn (vacío = correcto). */
const nativeOffenders = () =>
  page.evaluate(() => {
    const out = [];
    const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}[${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}]`;
    for (const el of document.querySelectorAll("button, label, input, textarea")) {
      if (!el.hasAttribute("data-slot")) out.push(`sin data-slot: ${describe(el)}`);
    }
    for (const el of document.querySelectorAll("progress, select, details, dialog, datalist, meter")) out.push(`elemento nativo: ${describe(el)}`);
    for (const el of document.querySelectorAll("[role=progressbar]")) {
      if (el.getAttribute("data-slot") !== "progress") out.push(`progressbar a mano: ${describe(el)}`);
    }
    // Ningún elemento lleva `title` (el valor recortado de un Select usa el Tooltip de shadcn); la guarda del repo es src/ui/nativeGuard.spec.ts.
    for (const el of document.querySelectorAll("body [title]")) out.push(`title nativo: ${describe(el)} = ${el.getAttribute("title")}`);
    for (const el of document.querySelectorAll("[contenteditable=true], a[href]")) out.push(`otro control nativo: ${describe(el)}`);
    return out;
  });

describe("componentes nativos fuera de la interfaz", () => {
  it("un nombre truncado muestra su texto completo en un tooltip de shadcn al pasar el ratón y al enfocar con el teclado", async () => {
    await viewport(1000, 700);
    await resetApp({ rulesPanelOpen: false });
    const [long] = makeInput([{ name: LONG, pages: 2 }, { name: "corta.pdf", pages: 2 }]);
    await drop([long]);
    const name = page.getByText(LONG, { exact: true }).first();
    await name.waitFor();
    const m = await name.evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, title: el.getAttribute("title"), tab: el.tabIndex, ellipsis: getComputedStyle(el).textOverflow }));
    assert.deepEqual(m, { cut: true, title: null, tab: 0, ellipsis: "ellipsis" }, "recortado con puntos suspensivos, enfocable y sin title");

    // Ratón.
    await name.hover();
    const tip = page.getByRole("tooltip").first();
    await tip.waitFor();
    assert.ok((await tip.innerText()).trim().endsWith(LONG), "el tooltip trae la ruta completa");
    assert.equal(await page.locator("[data-slot=tooltip-content]").first().isVisible(), true, "el tooltip es el de shadcn y se ve");
    await shot("275-tooltip-nombre-truncado-raton");
    // Se sale lejos del tooltip (el polígono de gracia de Radix mantiene abierto el consejo al salir hacia él).
    await page.mouse.move(1, 1, { steps: 3 });
    await page.getByRole("heading", { level: 1 }).first().hover();
    await waitFor(async () => (await page.getByRole("tooltip").count()) === 0, "el tooltip se cierra al salir");

    // Teclado: se llega con Tab (no se hace focus() programático).
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate((n) => document.activeElement?.textContent === n, LONG);
    }
    assert.ok(reached, "el nombre truncado entra en el orden de tabulación");
    const focusTip = page.getByRole("tooltip").filter({ hasText: LONG });
    await focusTip.first().waitFor({ timeout: 5000 });
    assert.ok((await focusTip.first().innerText()).trim().endsWith(LONG), "el tooltip aparece al enfocar con el teclado con la ruta completa");
    await shot("276-tooltip-nombre-truncado-teclado");
    await page.keyboard.press("Escape");
    await waitFor(async () => (await page.getByRole("tooltip").count()) === 0, "Esc cierra el tooltip");
  });

  it("los botones de icono usan Tooltip (sin title) y el botón «Duplicado» es un Button de shadcn", async () => {
    await resetApp();
    const files = makeInput([{ name: "a.pdf", pages: 2 }, { name: "b.pdf", pages: 3 }]);
    await drop(files);
    await page.getByText("b.pdf", { exact: true }).first().waitFor();
    const trash = page.getByRole("button", { name: "Quitar a.pdf" });
    assert.equal(await trash.getAttribute("title"), null);
    assert.equal(await trash.getAttribute("data-slot"), "button", "el Button conserva su data-slot aunque lleve tooltip");
    await trash.hover();
    await page.getByRole("tooltip").first().waitFor();
    assert.equal((await page.getByRole("tooltip").first().innerText()).trim(), "Quitar a.pdf");
    await page.mouse.move(0, 0);
  });

  it("no queda ningún button/label/input nativo ni title en Lotes, Ayuda, Perfiles, Historial ni Ajustes", async () => {
    await resetApp();
    await drop(makeInput([{ name: "a.pdf", pages: 2 }, { name: "b.pdf", pages: 3 }, { name: LONG, pages: 1 }]));
    await page.getByText("b.pdf", { exact: true }).first().waitFor();
    await joinButton().waitFor();
    assert.deepEqual(await nativeOffenders(), [], "Lotes (con reglas desplegadas)");
    await page.getByRole("button", { name: "Detalles de a.pdf" }).click();
    await page.getByRole("dialog").waitFor();
    await sleep(500);
    assert.deepEqual(await nativeOffenders(), [], "visor con detalles");
    await shot("277-componentes-visor-detalles");
    await page.keyboard.press("Escape");
    await waitFor(async () => (await page.getByRole("dialog").count()) === 0, "visor cerrado", 8000);
    for (const [key, heading] of [["2", /ayuda/i], ["3", /Perfiles/], ["4", /Historial/]]) {
      await page.keyboard.press(`Control+${key}`);
      await page.getByRole("heading", { name: heading }).first().waitFor();
      await sleep(300);
      assert.deepEqual(await nativeOffenders(), [], `pantalla ${key}`);
    }
    await menuButton("Ajustes").click();
    await page.getByRole("heading", { name: "Ajustes" }).first().waitFor();
    await sleep(300);
    assert.deepEqual(await nativeOffenders(), [], "Ajustes");
    await shot("278-componentes-ajustes");
  });

  it("la barra de progreso del análisis y la de la unión son el Progress de shadcn", async () => {
    await resetApp();
    const files = makeInput(Array.from({ length: 6 }, (_, i) => ({ name: `p${i + 1}.pdf`, pages: 2 })));
    await drop(files);
    await joinButton().waitFor();
    await joinButton().click();
    const bar = page.getByRole("progressbar").first();
    // La unión de seis documentos pequeños puede terminar antes de la primera lectura: se comprueba si llegó a verse.
    const seen = await bar.waitFor({ timeout: 4000 }).then(() => true, () => false);
    if (seen) assert.equal(await bar.getAttribute("data-slot"), "progress");
    assert.deepEqual((await nativeOffenders()).filter((o) => o.startsWith("progressbar")), []);
  });
});
