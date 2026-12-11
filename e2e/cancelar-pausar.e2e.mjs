// Lote E: pausar, reanudar y cancelar una unión real (spec §5.20, §7.6, §12.5) con facturas reales copiadas.
// Un documento por lote da muchos lotes con su propio qpdf: hay tiempo de pausar y cancelar a mitad.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, page, resetApp, shot, sleep, useApp, waitFor, choose } from "./harness.mjs";
import { corpus, heading, lotFiles, sha } from "./lote-b.mjs";
import { manyReal } from "./miniaturas-comun.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const TOTAL = 30;

/** Carga `TOTAL` facturas reales (copias) con un documento por lote y devuelve sus rutas y huellas. */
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

/** Espera, sin dormir a ciegas, a que la cuenta de lotes sellados no cambie durante `ms`: devuelve esa cuenta. */
async function sealedSettled(ms = 1500) {
  let last = -1;
  let since = Date.now();
  await waitFor(
    () => {
      const now = lotFiles().length;
      if (now !== last) {
        last = now;
        since = Date.now();
        return false;
      }
      return Date.now() - since >= ms;
    },
    "que dejen de sellarse lotes",
    60000,
  );
  return last;
}

const partFiles = () => listDir(DEST).filter((f) => f.endsWith(".part"));

describe("pausar, reanudar y cancelar una unión real", { skip }, () => {
  it("pausar detiene los lotes nuevos, reanudar los termina todos y los originales quedan intactos", async () => {
    const { files, before } = await loadOnePerLot();
    await joinButton().click();
    await waitFor(() => lotFiles().length >= 1, "el primer lote sellado", 60000);
    await page.getByRole("button", { name: "Pausar" }).click();
    await page.getByText(/En pausa/).waitFor();
    const frozen = await sealedSettled();
    assert.ok(frozen >= 1 && frozen < TOTAL, `la pausa llegó a mitad (${frozen} de ${TOTAL} lotes)`);
    await sleep(2500);
    assert.equal(lotFiles().length, frozen, "en pausa no se sella ningún lote más");
    assert.ok(await page.getByRole("button", { name: "Reanudar" }).isVisible(), "el botón pasa a «Reanudar»");
    assert.ok(await page.getByRole("progressbar").isVisible(), "la unión sigue en curso (no terminó ni se canceló)");
    await shot("150-union-en-pausa");

    await page.getByRole("button", { name: "Reanudar" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
    assert.equal(lotFiles().length, TOTAL, "reanudada, se sellan todos los lotes");
    assert.deepEqual(partFiles(), [], "ningún .part queda");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
    await shot("151-union-reanudada-terminada");
  });

  it("cancelar estando en pausa: se conservan los lotes sellados, no queda ningún .part y los originales no se tocan", async () => {
    const { files, before } = await loadOnePerLot();
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    await joinButton().click();
    await waitFor(() => lotFiles().length >= 2, "dos lotes sellados", 60000);
    await page.getByRole("button", { name: "Pausar" }).click();
    await page.getByText(/En pausa/).waitFor();
    const sealed = await sealedSettled();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await heading("Unión cancelada").waitFor({ timeout: 60000 });
    assert.equal(lotFiles().length, sealed, "cancelar no sella ni borra lotes: quedan los que ya estaban sellados");
    assert.ok(sealed >= 2 && sealed < TOTAL, `lotes sellados antes de cancelar: ${sealed} de ${TOTAL}`);
    assert.deepEqual(partFiles(), [], "sin .part (ningún lote a medias aparece como válido)");
    // Lo que sí se selló es un PDF completo: el que cuenta el resultado es el que hay en disco.
    const banner = await page.getByRole("heading", { name: "Unión cancelada" }).locator("xpath=ancestor::section[1]").innerText();
    assert.match(banner, new RegExp(`\\b${sealed}\\b`), `el resultado cuenta los ${sealed} lotes sellados`);
    await page.getByText("Los originales no se tocaron.").waitFor();
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
    assert.equal(files.every((f) => fs.existsSync(f)), true);
    await shot("152-cancelada-en-pausa");
  });

  it("«Nuevo lote» tras cancelar deja en el destino los lotes ya sellados y los originales intactos", async () => {
    const { before } = await loadOnePerLot();
    await joinButton().click();
    await waitFor(() => lotFiles().length >= 1, "el primer lote sellado", 60000);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await heading("Unión cancelada").waitFor({ timeout: 60000 });
    const first = lotFiles().length;
    assert.ok(first < TOTAL, "se canceló antes de terminar");
    await page.getByRole("button", { name: "Nuevo lote" }).click();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal(lotFiles().length, first, "«Nuevo lote» no borra lo sellado");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
  });
});
