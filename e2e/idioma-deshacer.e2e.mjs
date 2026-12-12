// Idioma de la interfaz (Ajustes) y «Deshacer» al quitar documentos, sobre la ventana real con facturas reales (copias).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, choose, copyReal, corpusPdfs, drop, joinButton, menuButton, page, resetApp, useApp, waitFor } from "./harness.mjs";

useApp();

const skip = corpusPdfs().length < 3 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));

describe("idioma y deshacer", { skip }, () => {
  it("el selector de idioma cambia la interfaz al instante, se guarda y se puede volver a español", async () => {
    await resetApp();
    await page.keyboard.press("Control+5");
    await page.getByRole("heading", { level: 1, name: "Ajustes" }).waitFor();
    assert.equal(await page.getByRole("heading", { level: 2, name: "Idioma" }).isVisible(), true);
    await choose("Idioma de la aplicación", "English");
    await page.getByRole("heading", { level: 2, name: "Language" }).waitFor();
    await waitFor(() => settingsFile().language === "en", "el idioma queda guardado");
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
    await choose("App language", "Español");
    await page.getByRole("heading", { level: 2, name: "Idioma" }).waitFor();
    await waitFor(() => settingsFile().language === "es", "vuelve a español");
  });

  it("«Quitar seleccionados» avisa con «Deshacer» y Ctrl+Z devuelve los documentos a su sitio", async () => {
    await resetApp();
    const files = copyReal(3);
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir habilitado");
    await page.getByRole("checkbox", { name: "Seleccionar todo" }).click();
    await page.getByRole("button", { name: "Quitar seleccionados" }).click();
    await page.getByText("Se quitaron 3 documentos de la lista.").waitFor();
    assert.equal(await page.locator("[data-row]").count(), 0);
    await page.getByRole("button", { name: "Deshacer" }).click();
    await page.getByText("Se restauraron 3 documentos.").waitFor();
    await waitFor(async () => (await page.locator("[data-row]").count()) === 3, "vuelven las tres filas");
    // Por teclado: se quita una fila y Ctrl+Z la devuelve.
    await page.getByRole("checkbox", { name: "Seleccionar todo" }).click();
    await page.getByRole("button", { name: "Quitar seleccionados" }).click();
    await page.getByText("Se quitaron 3 documentos de la lista.").waitFor();
    await page.keyboard.press("Control+z");
    await waitFor(async () => (await page.locator("[data-row]").count()) === 3, "Ctrl+Z devuelve las filas");
    assert.ok(await menuButton("Ajustes").isVisible());
  });
});
