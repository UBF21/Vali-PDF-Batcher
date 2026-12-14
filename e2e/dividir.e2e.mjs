// Spec B (modo dividir): ventana real y qpdf real. Un documento de 120 págs con límite 50 se parte en 3 piezas de 40; cada pieza
// trae EXACTAMENTE su rango; el original solo se mueve si todas sus piezas quedaron selladas y nunca se modifica.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { choose, DEST, drop, joinButton, listDir, makeInput, page, pageStream, pageStrings, pagesOf, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { heading, load, parseCsv, PROCESADOS, runAndWait } from "./lote-b.mjs";

useApp();

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const SET = { maxPages: 50, maxBytes: null, slackPercent: 0, indexSheet: false, summary: false };
const outputs = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
/** Primera y última página «grande pN» de un PDF unido, y cuántas páginas del documento grande lleva (las del lote que no son suyas no cuentan). */
function grandeRange(file) {
  const n = pagesOf(file);
  const label = (i) => pageStrings(pageStream(file, i))[0]?.match(/^grande p(\d+)$/)?.[1];
  let i = 1;
  while (i <= n && !label(i)) i++;
  if (i > n) return null;
  let j = n;
  while (!label(j)) j--;
  assert.equal(j - i + 1, Number(label(j)) - Number(label(i)) + 1, "las páginas del documento grande son contiguas en el lote");
  return { from: Number(label(i)), to: Number(label(j)), n };
}

/** Como `load`, pero con el modo dividir encendido las filas se llaman «grande_parte1.pdf»: se espera por el texto dado. */
async function loadWaiting(files, settings, text) {
  await resetApp(settings);
  await drop(files);
  await page.getByText(text).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
}

describe("dividir documentos que exceden (spec B)", () => {
  it("apagado por defecto: el documento de 120 págs queda solo y marcado «excede»", async () => {
    const [big, s1] = makeInput([{ name: "grande.pdf", pages: 120 }, { name: "peq1.pdf", pages: 5 }]);
    await load([big, s1], SET);
    await page.getByText(/excede el límite/).first().waitFor();
    assert.equal(await page.locator("[data-piece]").count(), 0);
  });

  it("confirma una sola vez; el plan muestra 3 piezas con su rango; cada pieza trae su rango exacto y el original se mueve", async () => {
    const [big, s1, s2] = makeInput([{ name: "grande.pdf", pages: 120 }, { name: "peq1.pdf", pages: 5 }, { name: "peq2.pdf", pages: 10 }]);
    const hash = sha(big);
    await load([big, s1, s2], SET);
    await page.getByRole("switch", { name: /Dividir los documentos/ }).click();
    await page.getByRole("button", { name: "Activar" }).click();
    for (const t of ["Pieza 1/3 · págs 1–40 de 120", "Pieza 2/3 · págs 41–80 de 120", "Pieza 3/3 · págs 81–120 de 120"]) await page.getByText(t).waitFor();
    assert.equal(await page.locator("[data-piece]").count(), 3);
    await page.getByRole("button", { name: "Quitar el documento completo grande.pdf" }).first().waitFor();
    await shot("201-dividir-piezas");
    // Apagar y volver a encender no vuelve a preguntar.
    await page.getByRole("switch", { name: /Dividir los documentos/ }).click();
    await page.getByRole("switch", { name: /Dividir los documentos/ }).click();
    await page.getByText("Pieza 1/3 · págs 1–40 de 120").waitFor();
    assert.equal(await page.getByRole("alertdialog").count(), 0, "no vuelve a preguntar");
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");

    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const seen = [];
    for (const f of outputs()) {
      const r = grandeRange(path.join(DEST, f));
      if (r) seen.push([r.from, r.to]);
    }
    assert.deepEqual(seen.sort((a, b) => a[0] - b[0]), [[1, 40], [41, 80], [81, 120]]);
    assert.equal(outputs().reduce((n, f) => n + pagesOf(path.join(DEST, f)), 0), 135);
    assert.ok(!fs.existsSync(big), "el original se movió porque todas sus piezas quedaron selladas");
    assert.equal(sha(path.join(PROCESADOS, "grande.pdf")), hash, "movido sin cambios");
    const csv = listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f));
    const [header, ...rows] = parseCsv(path.join(DEST, csv));
    const pieces = rows.filter((r) => /^grande_parte\d\.pdf$/.test(r[header.indexOf("documento")]));
    assert.equal(pieces.length, 3);
    assert.match(pieces[1][header.indexOf("nota")], /pieza 2\/3 de un documento dividido \(págs 41–80 del original\)/);
    assert.ok(pieces.every((r) => r[header.indexOf("ruta_original")].endsWith("grande.pdf")));
  });

  it("quitar una pieza quita el documento completo", async () => {
    const [big, s1] = makeInput([{ name: "grande.pdf", pages: 120 }, { name: "peq1.pdf", pages: 5 }]);
    await loadWaiting([big, s1], { ...SET, splitOversized: true, splitAck: true }, "Pieza 1/3 · págs 1–40 de 120");
    await page.getByText("Pieza 2/3 · págs 41–80 de 120").waitFor();
    await page.getByRole("button", { name: "Quitar el documento completo grande.pdf" }).first().click();
    await waitFor(async () => (await page.locator("[data-piece]").count()) === 0, "desaparecen las tres piezas");
    await page.getByText("peq1.pdf", { exact: true }).first().waitFor();
  });

  it("un documento de una página que excede por peso se avisa y no se parte", async () => {
    const [one] = makeInput([{ name: "foto.pdf", pages: 1 }]);
    await load([one], { ...SET, maxPages: null, maxBytes: 300, splitOversized: true, splitAck: true });
    await page.getByTestId("split-notice").waitFor();
    assert.equal(await page.locator("[data-piece]").count(), 0);
  });
});
