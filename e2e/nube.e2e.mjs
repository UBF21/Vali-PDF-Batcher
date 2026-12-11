// Lote F: archivos de OneDrive «solo en la nube» (spec §13). Un marcador de posición real de OneDrive no se puede fabricar sin
// OneDrive, pero Windows lo describe con atributos de archivo: aquí se marca una factura real con el atributo «sin conexión»
// (FILE_ATTRIBUTE_OFFLINE, `attrib +O`), que la app trata igual que los de OneDrive (OFFLINE / RECALL_ON_OPEN / RECALL_ON_DATA_ACCESS).
// Lo que NO se prueba aquí: la descarga real desde OneDrive (ver docs/verificacion-manual-m1.md).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { copyReal, corpusPdfs, DEST, drop, joinButton, listDir, page, pagesOf, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { parseCsv, sha } from "./lote-b.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const offline = (f, on = true) => execFileSync("attrib", [on ? "+O" : "-O", f], { stdio: "ignore" });
const marked = [];
const markOffline = (f) => {
  offline(f);
  marked.push(f);
};
afterEach(() => {
  for (const f of marked.splice(0)) if (fs.existsSync(f)) offline(f, false);
});

describe("OneDrive «solo en la nube» (spec §13)", { skip }, () => {
  it("se avisa antes de unir, queda como pendiente y el resto se une sin tocarlo", async () => {
    await resetApp();
    const files = copyReal(3);
    const cloud = files[1];
    const before = new Map(files.map((f) => [f, sha(f)]));
    markOffline(cloud);
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    const notice = page.getByTestId("cloud-notice");
    await notice.waitFor();
    assert.match((await notice.textContent()) ?? "", /1 documento está solo en la nube \(OneDrive\) y no se unirá/);
    assert.match((await notice.textContent()) ?? "", /Mantener siempre en este dispositivo/);
    const row = page.locator("[data-row]").filter({ hasText: path.basename(cloud) });
    assert.match((await row.textContent()) ?? "", /Solo en la nube · no se unirá/);
    await shot("205-solo-en-la-nube");

    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(lots.length, 1);
    assert.equal(pagesOf(path.join(DEST, lots[0])), pagesOf(files[0]) + pagesOf(files[2]), "el lote suma solo los dos documentos locales");
    // El reporte de pendientes nombra el archivo y el motivo.
    const pend = listDir(DEST).find((f) => f.startsWith("Pendientes_") && f.endsWith(".csv"));
    assert.ok(pend, "hay un reporte de pendientes");
    const rows = parseCsv(path.join(DEST, pend)).flat().join(" | ");
    assert.match(rows, new RegExp(path.basename(cloud).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(rows, /Solo en la nube/);
    offline(cloud, false);
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
  });

  it("no pide su miniatura ni sus detalles (no se descarga nada para dibujarlo)", async () => {
    await resetApp({ view: "thumbs" });
    const files = copyReal(2);
    markOffline(files[0]);
    await drop(files);
    await page.getByText(path.basename(files[0]), { exact: true }).first().waitFor();
    const state = await page.locator(`[data-testid="thumb-${path.basename(files[0])}"]`).first().getAttribute("data-state");
    assert.equal(state, "unavailable", "sin miniatura, sin lectura del archivo");
    // El backend real también lo rechaza si se le pide directamente.
    const r = await page.evaluate((p) => window.__TAURI_INTERNALS__.invoke("thumbnail", { path: p, width: 120, password: null }).then(() => "ok", (e) => String(e)), files[0]);
    assert.match(r, /solo en la nube/);
    const d = await page.evaluate((p) => window.__TAURI_INTERNALS__.invoke("document_details", { path: p, password: null }).then(() => "ok", (e) => String(e)), files[0]);
    assert.match(d, /solo en la nube/);
  });

  it("si un archivo pasa a la nube después de analizarlo, se excluye del lote con aviso y no se descarga", async () => {
    await resetApp();
    const files = copyReal(3);
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    assert.equal(await page.getByTestId("cloud-notice").count(), 0, "al cargar todos eran locales");
    markOffline(files[2]);
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(lots.length, 1);
    assert.equal(pagesOf(path.join(DEST, lots[0])), pagesOf(files[0]) + pagesOf(files[1]), "el lote deja fuera el archivo que pasó a la nube");
    const text = (await page.locator("body").textContent()) ?? "";
    assert.match(text, /solo en la nube/i, "el resultado lo avisa");
    await shot("206-nube-tras-analizar");
  });

  it("al añadir una carpeta, un archivo solo en la nube se incluye (no se lee) y se marca como pendiente", async () => {
    await resetApp();
    const files = copyReal(3);
    markOffline(files[0]);
    await drop([path.dirname(files[0])]);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    assert.equal(await page.getByTestId("cloud-notice").count(), 1);
  });
});
