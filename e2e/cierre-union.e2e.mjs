// Lote F: confirmar el cierre de la app durante una unión (spec §13) con una unión real de facturas del corpus.
// El cierre se pide con el comando real de la ventana (`plugin:window|close`), que dispara el mismo evento que la X de la barra.
// Este archivo termina cerrando la aplicación de verdad, así que el cierre efectivo va en la última prueba.
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, page, rawInvoke, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { corpus, lotFiles, sha } from "./lote-b.mjs";
import { manyReal } from "./miniaturas-comun.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const TOTAL = 30;
const CDP = `http://127.0.0.1:${process.env.E2E_CDP_PORT ?? 9334}/json/version`;
const partFiles = () => listDir(DEST).filter((f) => f.endsWith(".part"));
const requestClose = () => rawInvoke("plugin:window|close", { label: "main" });
const dialog = () => page.getByRole("alertdialog", { name: "¿Cerrar durante la unión?" });
const appAlive = () => fetch(CDP, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

/** `TOTAL` facturas reales (copias) con un documento por lote: muchos lotes, hay tiempo de cerrar a mitad. */
async function loadOnePerLot() {
  const files = manyReal(TOTAL);
  const before = new Map(files.map((f) => [f, sha(f)]));
  await resetApp();
  await drop(files);
  await page.getByText(path.basename(files.at(-1)), { exact: true }).waitFor({ timeout: 60000 });
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
  await page.getByLabel("Máx. páginas por lote").fill("1");
  await page.getByText(new RegExp(`Lote ${TOTAL} ·`)).waitFor();
  return { files, before };
}

describe("cerrar la ventana durante una unión (spec §13)", { skip }, () => {
  it("«Seguir uniendo» deja la ventana abierta y la unión continúa hasta terminar", async () => {
    const { before } = await loadOnePerLot();
    await joinButton().click();
    await waitFor(() => lotFiles().length >= 1, "el primer lote sellado", 60000);
    await page.getByRole("button", { name: "Pausar" }).click(); // en pausa: la unión sigue «en curso» y da tiempo a mirar
    await page.getByText(/En pausa/).waitFor();
    await requestClose();
    await dialog().waitFor();
    assert.match((await dialog().textContent()) ?? "", /Si cierras ahora se cancela/);
    await shot("207-cerrar-durante-union");
    await page.getByRole("button", { name: "Seguir uniendo" }).click();
    await dialog().waitFor({ state: "hidden" });
    assert.ok(await appAlive(), "la aplicación sigue abierta");
    assert.ok(await page.getByRole("button", { name: "Reanudar" }).isVisible(), "la unión sigue en curso, en pausa");
    await page.getByRole("button", { name: "Reanudar" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
    assert.equal(lotFiles().length, TOTAL, "se sellaron todos los lotes");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
  });
});

describe("cerrar de verdad", { skip }, () => {
  it("«Cancelar y cerrar» cancela la unión, conserva los lotes sellados, no deja .part ni toca los originales y cierra la aplicación", async () => {
    const { before } = await loadOnePerLot();
    await joinButton().click();
    await waitFor(() => lotFiles().length >= 2, "dos lotes sellados", 60000);
    await requestClose();
    await dialog().waitFor();
    await page.getByRole("button", { name: "Cancelar y cerrar" }).click();
    // La aplicación termina sola (el proceso muere y el puerto de depuración deja de responder).
    await waitFor(async () => !(await appAlive()), "que la aplicación se cierre", 60000);
    const sealed = lotFiles().length;
    assert.ok(sealed >= 2 && sealed < TOTAL, `se conservan los lotes sellados y no se hicieron todos (${sealed} de ${TOTAL})`);
    assert.deepEqual(partFiles(), [], "ningún .part queda");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
  });
});
