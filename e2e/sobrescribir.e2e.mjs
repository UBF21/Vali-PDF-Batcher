// Confirmación explícita de «Sobrescribir» (spec madre §5.4) sobre la ventana real, con PDFs sintéticos propios.
// Con la política «sobrescribir» y archivos ya presentes con el nombre de un lote, la unión NO arranca hasta que la persona
// confirma: Cancelar (o Esc) no toca nada y el foco empieza en Cancelar.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, pagesOf, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";

useApp();

const OLD = "CONTENIDO-ANTERIOR-NO-ES-UN-PDF";
const EXISTING = () => path.join(DEST, "Lote_001_p2.pdf");
const dialog = () => page.getByRole("alertdialog", { name: "¿Sobrescribir archivos existentes?" });
const parts = () => listDir(DEST).filter((f) => f.endsWith(".part"));

async function prepare(conflict, { existing = true } = {}) {
  await resetApp({ conflict });
  fs.mkdirSync(DEST, { recursive: true });
  if (existing) fs.writeFileSync(EXISTING(), OLD);
  const files = makeInput([
    { name: "a.pdf", pages: 1 },
    { name: "b.pdf", pages: 1 },
  ]);
  await drop(files);
  await page.getByText("b.pdf", { exact: true }).waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
  return files;
}

describe("«Sobrescribir» pide confirmación explícita (spec §5.4)", () => {
  it("con un archivo existente muestra el diálogo, lista el nombre, avisa y deja el foco en Cancelar; no escribe nada", async () => {
    await prepare("overwrite");
    await joinButton().click();
    await dialog().waitFor();
    const text = (await dialog().textContent()) ?? "";
    assert.match(text, /ya existe 1 archivo/);
    assert.match(text, /no se puede deshacer/);
    assert.match(text, /Lote_001_p2\.pdf/);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Cancelar", "el foco seguro está en Cancelar");
    await shot("212-confirmar-sobrescribir");
    await sleep(800);
    assert.equal(fs.readFileSync(EXISTING(), "utf8"), OLD, "mientras se decide no se toca el archivo");
    assert.deepEqual(listDir(DEST), ["Lote_001_p2.pdf"]);
    assert.equal(await page.getByRole("heading", { name: "Todo unido correctamente" }).count(), 0, "la unión no arrancó");
  });

  it("Cancelar cierra el diálogo, deja intacto el archivo y la persona puede seguir editando (la lista sigue)", async () => {
    await prepare("overwrite");
    await joinButton().click();
    await dialog().waitFor();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await dialog().waitFor({ state: "hidden" });
    await sleep(800);
    assert.equal(fs.readFileSync(EXISTING(), "utf8"), OLD);
    assert.deepEqual(listDir(DEST), ["Lote_001_p2.pdf"]);
    assert.ok(await joinButton().isEnabled(), "se puede volver a pedir la unión");
    assert.ok(await page.getByText("a.pdf", { exact: true }).isVisible(), "la lista de documentos sigue");
  });

  it("Esc equivale a Cancelar", async () => {
    await prepare("overwrite");
    await joinButton().click();
    await dialog().waitFor();
    await page.keyboard.press("Escape");
    await dialog().waitFor({ state: "hidden" });
    await sleep(600);
    assert.equal(fs.readFileSync(EXISTING(), "utf8"), OLD);
  });

  it("Sobrescribir confirma: el archivo se reemplaza por el PDF unido, sin sufijo ni .part", async () => {
    await prepare("overwrite");
    await joinButton().click();
    await dialog().waitFor();
    await page.getByRole("button", { name: "Sobrescribir" }).click();
    await page.getByRole("heading", { name: "Todo unido correctamente" }).waitFor({ timeout: 60000 });
    assert.deepEqual(listDir(DEST).filter((f) => !/^(Resumen|Reporte|Pendientes)/.test(f) && !f.endsWith(".csv")), ["Lote_001_p2.pdf"]);
    assert.equal(pagesOf(EXISTING()), 2, "ahora es el PDF unido de 2 páginas");
    assert.equal(parts().length, 0);
  });

  it("sin archivos que pisar no pregunta: la unión arranca directamente", async () => {
    await prepare("overwrite", { existing: false });
    await joinButton().click();
    await page.getByRole("heading", { name: "Todo unido correctamente" }).waitFor({ timeout: 60000 });
    assert.equal(await dialog().count(), 0);
    assert.equal(pagesOf(EXISTING()), 2);
  });

  it("con «Renombrar» (otra política) no pregunta y conserva el archivo anterior", async () => {
    await prepare("rename");
    await joinButton().click();
    await page.getByRole("heading", { name: "Todo unido correctamente" }).waitFor({ timeout: 60000 });
    assert.equal(fs.readFileSync(EXISTING(), "utf8"), OLD, "el anterior sigue intacto");
    assert.ok(listDir(DEST).includes("Lote_001_p2 (2).pdf"), "el nuevo recibe el sufijo");
  });
});
