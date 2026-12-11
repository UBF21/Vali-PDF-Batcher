// Lote E: orden manual (spec §5.2) en la ventana real con facturas reales: Subir/Bajar y Alt+flecha reordenan, el plan y el
// PDF unido siguen ese orden (marcadores en el orden elegido) y el criterio se guarda como «manual» en los ajustes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, copyReal, corpusPdfs, DEST, drop, joinButton, page, resetApp, shot, useApp, waitFor, choose } from "./harness.mjs";
import { lotFiles, outline } from "./lote-b.mjs";
import { names } from "./miniaturas-comun.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const order = () => page.locator("li[data-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-path").split(/[\\/]/).pop()));

describe("orden manual (spec §5.2)", { skip }, () => {
  it("Subir, Bajar y Alt+flecha reordenan; el lote se une en ese orden y el criterio se guarda como «manual»", async () => {
    await resetApp();
    const files = copyReal(4);
    const [a, b, c, d] = names(files);
    await drop(files);
    for (const n of [a, b, c, d]) await page.getByText(n, { exact: true }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: /^Subir/ }).count(), 0, "con el orden natural no hay botones de mover");
    await choose("Orden", "Manual (subir y bajar cada fila)");
    await page.getByRole("button", { name: `Subir ${c}` }).waitFor();
    assert.deepEqual(await order(), [a, b, c, d], "al pasar a manual conserva el orden actual");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8")).order === "manual", "orden «manual» guardado");

    await page.getByRole("button", { name: `Subir ${c}` }).click();
    await waitFor(async () => (await order()).join() === [a, c, b, d].join(), "c sube una posición");
    await page.getByRole("button", { name: `Bajar ${a}` }).click();
    await waitFor(async () => (await order()).join() === [c, a, b, d].join(), "a baja una posición");
    await shot("190-orden-manual-botones");

    // Con el teclado: Alt+↓ baja la fila enfocada y el foco la sigue.
    await page.locator("li[data-row]", { hasText: d }).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await waitFor(async () => (await order()).join() === [c, a, d, b].join(), "Alt+↑ sube d");
    await waitFor(() => page.evaluate((n) => document.activeElement?.getAttribute("data-path")?.endsWith(n), d), "el foco sigue a la fila movida");
    await page.keyboard.press("Alt+ArrowUp");
    await waitFor(async () => (await order()).join() === [c, d, a, b].join(), "Alt+↑ otra vez");

    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const [lot] = lotFiles();
    const titles = outline(path.join(DEST, lot)).map((o) => o.title);
    assert.deepEqual(titles, [c, d, a, b].map((n) => n.replace(/.pdf$/, "")), "los marcadores del PDF unido van en el orden manual");
    await shot("191-orden-manual-unido");
  });

  it("con el criterio manual ya guardado, cada documento de un lote ofrece Subir y Bajar", async () => {
    await resetApp({ order: "manual" });
    const files = copyReal(3);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: /^Subir / }).count(), 3);
    assert.equal(await page.getByRole("button", { name: /^Bajar / }).count(), 3);
  });
});
