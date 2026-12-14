// Errores de las herramientas (qpdf) en la ventana real: el motivo sale traducido y a nivel de error, y el texto original de qpdf
// queda en un «Detalle técnico» plegable (teclado, seleccionable, copiable). PDFs sintéticos propios: no usa el corpus.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import path from "node:path";

useApp();

const lotFiles = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
const reason = () => page.getByTestId("failure-reason");
const trigger = () => reason().getByRole("button", { name: "Detalle técnico", exact: true });

/** Tres PDFs válidos (analizan bien), el segundo se estropea después de cargarlo con el mismo tamaño y la misma fecha. */
async function runWithBroken(damage) {
  const files = makeInput([
    { name: "a1_factura.pdf", pages: 1 },
    { name: "a2_factura.pdf", pages: 1 },
    { name: "a3_factura.pdf", pages: 1 },
  ]);
  const victim = files[1];
  await resetApp();
  await drop(files);
  for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
  await page.getByLabel("Máx. páginas por lote").fill("1");
  await page.getByText(/Lote 3 ·/).waitFor();
  const { atime, mtime } = fs.statSync(victim);
  const bytes = Buffer.from(fs.readFileSync(victim));
  fs.writeFileSync(victim, damage(bytes));
  fs.utimesSync(victim, atime, mtime);
  await joinButton().click();
  await page.getByRole("heading", { name: "Unión terminada con avisos" }).waitFor({ timeout: 90000 });
  return victim;
}

describe("error de qpdf traducido con detalle técnico", () => {
  it("un archivo que dejó de ser PDF: motivo en español a nivel de error, sin el texto en inglés a la vista", async () => {
    await runWithBroken((b) => Buffer.alloc(b.length, 0));
    assert.equal(lotFiles().length, 2, "los otros dos lotes se sellaron");
    await reason().waitFor();
    assert.equal(await reason().getAttribute("role"), "alert");
    const text = await reason().innerText();
    assert.match(text, /Lote 2: PDF dañado: el archivo no es un PDF válido/);
    assert.doesNotMatch(text, /can't find PDF header|WARNING|qpdf/i, "el texto original no se muestra mientras el detalle está plegado");
    assert.equal(await trigger().getAttribute("aria-expanded"), "false");
    assert.equal(await page.getByTestId("tech-detail-text").count(), 0);
    // Qué PDF falló se ve a simple vista, sin abrir el detalle técnico (resumen y tarjeta del lote).
    assert.match(text, /Archivo: a2_factura\.pdf/);
    await page.getByTestId("lot-error-file").waitFor();
    assert.equal(await page.getByTestId("lot-error-file").innerText(), "Archivo: a2_factura.pdf");
    // La tarjeta del lote fallido también lleva el motivo traducido.
    await page.getByText(/el archivo no es un PDF válido/).first().waitFor();
    await shot("167-error-herramienta-traducido");
  });

  it("el detalle técnico se abre con el teclado, muestra el texto original de qpdf y se puede copiar", async () => {
    await runWithBroken((b) => Buffer.alloc(b.length, 0));
    await trigger().focus();
    await page.keyboard.press("Enter");
    assert.equal(await trigger().getAttribute("aria-expanded"), "true");
    const raw = page.getByTestId("tech-detail-text").first();
    await raw.waitFor();
    const original = await raw.innerText();
    assert.match(original, /can't find PDF header/);
    assert.match(original, /unable to find trailer dictionary/);
    assert.equal(await raw.getAttribute("lang"), "en");
    // Es texto seleccionable (no un campo deshabilitado ni una imagen).
    assert.equal(await raw.evaluate((el) => getComputedStyle(el).userSelect), "text");
    // El botón de copiar deja el original completo en el portapapeles.
    await page.evaluate(() => {
      window.__copied = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => void window.__copied.push(t) } });
    });
    await reason().getByRole("button", { name: "Copiar detalle técnico" }).click();
    await waitFor(async () => (await page.evaluate(() => window.__copied.length)) === 1, "se copió el detalle técnico");
    assert.equal((await page.evaluate(() => window.__copied[0])).trim(), original.trim());
    await shot("168-error-herramienta-detalle-tecnico");
    // Espacio lo vuelve a plegar.
    await trigger().focus();
    await page.keyboard.press("Space");
    assert.equal(await trigger().getAttribute("aria-expanded"), "false");
  });

  it("otro error conocido (estructura irrecuperable) sale con su propia frase y su propio original", async () => {
    await runWithBroken((b) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(b.length - 9, 32)]));
    await reason().waitFor();
    assert.match(await reason().innerText(), /qpdf intentó reconstruir la estructura del documento y no pudo recuperarlo/);
    await trigger().click();
    assert.match(await page.getByTestId("tech-detail-text").first().innerText(), /Attempting to reconstruct cross-reference table/);
    await shot("169-error-herramienta-irrecuperable");
  });
});
