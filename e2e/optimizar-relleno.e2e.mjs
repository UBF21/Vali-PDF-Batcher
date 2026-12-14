// Spec A (optimizar relleno): ventana real. Apagado por defecto no cambia nada; encendido adelanta el documento que cabe
// (marca, cabecera del lote, ganancia), el PDF unido y el reporte lo reflejan y con orden manual no actúa.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, choose, DEST, listDir, makeInput, page, pagesOf, shot, useApp, waitFor } from "./harness.mjs";
import { heading, load, outline, parseCsv, runAndWait } from "./lote-b.mjs";

useApp();

const SET = { maxPages: 50, maxBytes: null, slackPercent: 0, splitAck: true, indexSheet: false, summary: false };
const files = () => makeInput([{ name: "a30.pdf", pages: 30 }, { name: "b30.pdf", pages: 30 }, { name: "c15.pdf", pages: 15 }, { name: "d20.pdf", pages: 20 }]);
const lotPages = () => listDir(DEST).filter((f) => f.endsWith(".pdf")).map((f) => pagesOf(path.join(DEST, f)));
const order = () => page.locator("li[data-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-path").split(/[\\/]/).pop()));
const fillSwitch = () => page.getByRole("switch", { name: /Optimizar relleno/ });

describe("optimizar relleno (spec A)", () => {
  it("apagado por defecto: tres lotes en el orden de siempre, sin marcas ni ganancia", async () => {
    await load(files(), SET);
    await page.getByText(/Lote 3 ·/).waitFor();
    assert.deepEqual(await order(), ["a30.pdf", "b30.pdf", "c15.pdf", "d20.pdf"]);
    assert.equal(await page.locator("[data-advanced]").count(), 0);
    assert.equal(await page.getByTestId("fill-gain").count(), 0);
    assert.equal(await fillSwitch().getAttribute("aria-checked"), "false");
  });

  it("encendido: c15 se adelanta al lote 1 (45 págs), se marca, la cabecera y la ganancia lo dicen, y el PDF unido y el reporte coinciden", async () => {
    await load(files(), SET);
    await fillSwitch().click();
    await page.getByLabel("Documentos que se miran hacia adelante").waitFor();
    await waitFor(async () => (await order()).join() === "a30.pdf,c15.pdf,b30.pdf,d20.pdf", "el plan adelanta c15");
    await page.getByRole("img", { name: "Adelantado desde la posición 3" }).waitFor();
    await page.getByText(/Lote 1 · 45\/50 págs.*· 1 adelantado/).waitFor();
    assert.match(await page.getByTestId("fill-gain").innerText(), /Relleno optimizado: \d+ % → \d+ %/);
    await shot("200-optimizar-relleno");

    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.deepEqual(lotPages().sort(), [45, 50]);
    const first = listDir(DEST).filter((f) => f.endsWith(".pdf")).find((f) => pagesOf(path.join(DEST, f)) === 45);
    assert.deepEqual(outline(path.join(DEST, first)).map((o) => [o.title, o.page]), [["a30", 1], ["c15", 31]], "c15 empieza en la página 31");
    const csv = listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f));
    const [header, ...rows] = parseCsv(path.join(DEST, csv));
    const col = (n) => header.indexOf(n);
    const byDoc = Object.fromEntries(rows.map((r) => [r[col("documento")], r]));
    assert.equal(byDoc["c15.pdf"][col("orden_original")], "3");
    assert.equal(byDoc["c15.pdf"][col("orden_en_lote")], "2");
    assert.match(byDoc["c15.pdf"][col("nota")], /adelantado desde #3/);
    assert.equal(byDoc["b30.pdf"][col("orden_original")], "2");
    assert.equal(byDoc["a30.pdf"][col("nota")], "");
  });

  it("con orden manual el interruptor queda deshabilitado y el orden se respeta tal cual", async () => {
    await load(files(), { ...SET, fillOptimize: true });
    await waitFor(async () => (await order()).join() === "a30.pdf,c15.pdf,b30.pdf,d20.pdf", "con el modo encendido adelanta");
    await choose("Orden", "Manual (subir y bajar cada fila)");
    await waitFor(async () => (await fillSwitch().isDisabled()) === true, "el interruptor se deshabilita");
    await waitFor(async () => (await page.locator("[data-advanced]").count()) === 0, "ya no hay adelantados");
    await page.getByText(/Lote 3 ·/).waitFor();
  });

  it("el valor de k se guarda en los ajustes", async () => {
    await load(files(), { ...SET, fillOptimize: true, fillLookahead: 7 });
    await page.getByLabel("Documentos que se miran hacia adelante").waitFor();
    assert.equal(await page.getByLabel("Documentos que se miran hacia adelante").inputValue(), "7");
    await page.getByLabel("Documentos que se miran hacia adelante").fill("9");
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8")).fillLookahead === 9, "k = 9 guardado");
    assert.equal(JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8")).fillOptimize, true);
  });
});
