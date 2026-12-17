// P4 (reintento verificable de lotes fallidos): ventana real y qpdf real. Un original abierto por otro programa hace fallar UN lote;
// «Reintentar N lotes fallidos» repite solo ese lote con el mismo número y nombre, sin tocar los sellados, escribe un reporte
// «_reintentoN», marca el lote y deja una sola entrada en el historial. Con cifrado, la clave se vuelve a pedir y no queda en ningún archivo.
// El original se bloquea SIN compartir la lectura (`holdOpen(…, "None")`): con lectura compartida qpdf lo abre y el lote no falla.
// Se corre a mano con `node --test --test-concurrency=1 e2e/reintento-lotes.e2e.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, joinButton, listDir, makeInput, page, pagesOf, QPDF, sleep, TEST_PASSWORD, useApp, waitFor } from "./harness.mjs";
import { heading, holdOpen, load } from "./lote-b.mjs";

useApp();

const SET = { maxPages: 3, maxBytes: null, slackPercent: 0, indexSheet: false, summary: true, bookmarks: true, conflict: "rename" };
const pdfs = () => listDir(DEST).filter((f) => /\.pdf$/i.test(f));
const reports = () => listDir(DEST).filter((f) => /^Reporte_.*\.csv$/i.test(f));
const retryButton = () => page.getByRole("button", { name: "Reintentar 1 lote fallido" });
const files3 = () => makeInput([{ name: "uno.pdf", pages: 3 }, { name: "dos.pdf", pages: 3 }, { name: "tres.pdf", pages: 3 }]);
const dialog = () => page.getByTestId("encrypt-dialog");

/** Todos los archivos bajo una carpeta (recursivo). */
function allFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** Escribe la clave de pruebas en el diálogo de cifrado y confirma. */
async function typeKey() {
  await dialog().waitFor();
  await dialog().getByLabel("Contraseña para abrir").fill(TEST_PASSWORD);
  await dialog().getByLabel("Repetir contraseña").fill(TEST_PASSWORD);
  await dialog().getByRole("button", { name: "Cifrar y unir" }).click();
}

/** Une con el segundo original abierto por otro programa: sellan los lotes 1 y 3 y falla el 2. */
async function failOneLot(settings, withKey = false) {
  const inputs = files3();
  await load(inputs, settings);
  const lock = await holdOpen(inputs[1], "None");
  try {
    await joinButton().click();
    if (withKey) await typeKey();
    await page.getByText(/en uso por otro programa/).first().waitFor({ timeout: 90000 });
  } finally {
    lock.release();
  }
  await sleep(500);
}

/** Código de salida de qpdf con la clave de pruebas (0 y 3 = abre). */
function qpdfCode(file) {
  try {
    execFileSync(QPDF, [`--password=${TEST_PASSWORD}`, "--check", file], { stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status ?? -1;
  }
}

describe("reintento de lotes fallidos (P4)", () => {
  it("reintenta solo el lote fallido: mismo nombre, sin tocar los sellados, reporte _reintento1, lote marcado y una sola entrada en el historial", async () => {
    await failOneLot(SET);
    const before = pdfs();
    assert.equal(before.length, 2, "sellaron dos lotes; el otro (el 2) falló");
    const stat = Object.fromEntries(before.map((f) => [f, fs.statSync(path.join(DEST, f)).mtimeMs]));
    await retryButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 90000 });

    const after = pdfs();
    assert.equal(after.length, 3, "ahora están los tres lotes");
    assert.ok(before.every((f) => after.includes(f)), "los dos primeros siguen con su nombre");
    for (const f of before) assert.equal(fs.statSync(path.join(DEST, f)).mtimeMs, stat[f], `${f} no se tocó`);
    for (const f of after) assert.equal(pagesOf(path.join(DEST, f)), 3);
    assert.ok(after.some((f) => /002/.test(f)), "el lote 2 conserva su número");
    assert.ok(!after.some((f) => /\(\d\)/.test(f)), "ningún lote salió con sufijo de colisión");

    assert.ok(reports().some((f) => /_reintento1\.csv$/.test(f)), "hay un reporte del reintento");
    await page.getByTestId("retry-summary").waitFor();
    assert.match((await page.getByTestId("retry-summary").textContent()) ?? "", /1 de 1 lotes sellados/);
    await page.getByTestId("retried-badge").first().waitFor();

    const history = JSON.parse(fs.readFileSync(path.join(APPDATA, "history.json"), "utf8"));
    assert.equal(history.entries.length, 1, "una sola entrada para la corrida");
    assert.equal(history.entries[0].retries, 1);
    assert.equal(history.entries[0].outcome, "ok");
  });

  it("si el lote vuelve a fallar sigue ofreciendo reintentar y, tras 5 intentos, lo dice y deja de ofrecerlo", async () => {
    const inputs = files3();
    await load(inputs, SET);
    const lock = await holdOpen(inputs[1], "None");
    try {
      await joinButton().click();
      await page.getByText(/en uso por otro programa/).first().waitFor({ timeout: 90000 });
      for (let i = 1; i <= 4; i++) {
        await retryButton().click();
        await waitFor(async () => (await page.getByText(`Reintentos: ${i} de 5`).count()) > 0, `contador de reintentos ${i}`, 60000);
      }
      // El quinto: el contador da paso al aviso del límite (que ya dice las 5 veces) y el botón queda deshabilitado.
      await retryButton().click();
      await page.getByText(/Ya reintentaste esta corrida 5 veces/).waitFor({ timeout: 60000 });
      await page.getByText(/en uso por otro programa/).first().waitFor({ timeout: 60000 });
      assert.equal(await retryButton().isDisabled(), true, "al quinto intento ya no se puede más");
    } finally {
      lock.release();
    }
  });

  it("con cifrado de salida la clave se vuelve a pedir y no queda en ningún archivo de datos ni de salida", async () => {
    await failOneLot({ ...SET, encryptOutput: true }, true);
    await retryButton().click();
    await dialog().waitFor();
    assert.equal(await dialog().getByLabel("Contraseña para abrir").inputValue(), "", "la clave anterior no se recuerda");
    await typeKey();
    await heading("Todo unido correctamente").waitFor({ timeout: 90000 });

    for (const f of pdfs()) assert.ok([0, 3].includes(qpdfCode(path.join(DEST, f))), `${f} abre con la clave`);
    const needle = Buffer.from(TEST_PASSWORD);
    for (const f of [...allFiles(APPDATA), ...allFiles(DEST)]) {
      if (/\.pdf$/i.test(f)) continue;
      if (fs.statSync(f).size < 50_000_000 && fs.readFileSync(f).includes(needle)) assert.fail(`la clave aparece en ${f}`);
    }
  });
});
