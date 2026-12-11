// Lote E: destino por defecto «Unidos» junto al origen (spec §5.4) y acciones de las tarjetas de la vista Miniaturas, que no
// pueden taparle la miniatura (deuda de la captura 109), con geometría real medida en la ventana.
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { copyReal, corpusPdfs, drop, joinButton, listDir, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { names } from "./miniaturas-comun.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

describe("destino por defecto (spec §5.4)", { skip }, () => {
  it("sin destino elegido, al cargar PDFs de una carpeta propone «Unidos» dentro de ella y la unión escribe ahí", async () => {
    await resetApp({ destination: "" });
    const files = copyReal(3);
    await drop(files);
    const expected = path.join(path.dirname(files[0]), "Unidos");
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await waitFor(async () => (await page.getByText(/Unidos/).count()) > 0, "la carpeta «Unidos» aparece en «Guardar en»");
    await shot("188-destino-por-defecto-unidos");
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir habilitado con el destino propuesto");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    assert.ok(listDir(expected).some((f) => f.endsWith(".pdf")), `el lote está en ${expected}`);
    assert.deepEqual(listDir(path.dirname(files[0])).filter((f) => /^Lote_/.test(f)), [], "no se escribió junto a los originales, sino en «Unidos»");
  });

  it("un destino ya elegido manda: no se reemplaza al cargar PDFs", async () => {
    await resetApp();
    const files = copyReal(2);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await page.waitForTimeout(600);
    assert.equal(await page.getByText(/\\Unidos/).count(), 0, "el destino elegido en los ajustes se respeta");
  });
});

describe("acciones de las tarjetas en Miniaturas", { skip }, () => {
  it("al pasar el ratón o enfocar, info, carpeta y tacho aparecen debajo de la miniatura sin taparla", async () => {
    await resetApp({ view: "thumbs" });
    const files = copyReal(3);
    await drop(files);
    const grid = page.getByTestId("lot-grid");
    await grid.waitFor();
    const [first] = names(files);
    const card = page.locator("li[data-row]", { hasText: first });
    const actions = card.locator("[data-slot=card-actions]");
    const sheet = card.locator("[data-slot=card-sheet]");
    await sheet.waitFor();
    const opacity = () => actions.evaluate((el) => Number(getComputedStyle(el).opacity));
    assert.equal(await opacity(), 0, "en reposo las acciones no se ven");
    await card.hover();
    await waitFor(async () => (await opacity()) === 1, "las acciones aparecen al pasar el ratón");
    const s = await sheet.boundingBox();
    const buttons = await actions.getByRole("button").all();
    assert.equal(buttons.length, 3, "info, carpeta y tacho");
    for (const b of buttons) {
      const r = await b.boundingBox();
      const overlap = Math.min(s.y + s.height, r.y + r.height) - Math.max(s.y, r.y);
      assert.ok(overlap <= 0 || r.y >= s.y + s.height - 1, `«${await b.getAttribute("aria-label")}» no tapa la miniatura (solapa ${overlap}px)`);
      assert.ok(r.height >= 40 && r.width >= 40, "objetivo táctil de al menos 40 px");
    }
    await shot("189-miniaturas-acciones-bajo-la-hoja");
    // Con el teclado también aparecen (foco dentro de la tarjeta) y siguen operables.
    await page.mouse.move(2, 2);
    await waitFor(async () => (await opacity()) === 0, "se ocultan al salir el ratón");
    await buttons[0].focus();
    await waitFor(async () => (await opacity()) === 1, "aparecen con el foco del teclado");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
  });
});
