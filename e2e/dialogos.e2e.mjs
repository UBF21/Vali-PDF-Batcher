// Diálogos nativos (Buscar PDFs / Elegir carpeta / Guardar como): se simulan con una respuesta fija sobre la
// ventana real; el resto del flujo (análisis, plan, unión) usa el backend verdadero y facturas reales.
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { copyReal, corpusPdfs, dialogCalls, page, resetApp, shot, stubDialogs, useApp } from "./harness.mjs";

useApp();

const skip = corpusPdfs().length < 3 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

describe("diálogos nativos", { skip }, () => {
  it("«Buscar PDFs» abre el selector de archivos y carga lo elegido", async () => {
    await resetApp();
    const files = copyReal(3);
    await stubDialogs({ open: files });
    await page.getByRole("button", { name: "Buscar archivos PDF" }).click();
    for (const f of files) await page.getByText(path.basename(f)).waitFor();
    const calls = await dialogCalls();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args.options.multiple, true, "permite elegir varios");
    assert.deepEqual(calls[0].args.options.filters[0].extensions, ["pdf"], "solo PDF");
    await shot("60-buscar-pdfs");
  });

  it("«Elegir carpeta» abre el selector de carpetas y carga los PDFs de su interior", async () => {
    await resetApp();
    const files = copyReal(4);
    await stubDialogs({ open: path.dirname(files[0]) });
    await page.getByRole("button", { name: "Elegir una carpeta con PDFs" }).click();
    for (const f of files) await page.getByText(path.basename(f)).waitFor();
    assert.equal((await dialogCalls())[0].args.options.directory, true);
  });

  it("cancelar el selector no cambia nada", async () => {
    await resetApp();
    await stubDialogs({ open: null });
    await page.getByRole("button", { name: "Buscar archivos PDF" }).click();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal((await dialogCalls()).length, 1);
  });

  it("«Guardar en» del panel de reglas elige la carpeta de destino", async () => {
    await resetApp({ destination: "" });
    const dest = path.join(path.dirname(copyReal(1)[0]), "salida-elegida");
    await stubDialogs({ open: dest });
    await page.getByRole("button", { name: /Elegir carpeta…/ }).click();
    await page.getByText(/salida-elegida/).first().waitFor();
  });
});
