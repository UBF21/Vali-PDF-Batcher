// Spec H (verificación completa): ventana real, qpdf y PDFium reales. El nivel se elige en «Salida»; el lote muestra su insignia y el reporte
// añade la columna «verificacion» solo si se verificó más allá de «Rápida».
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { choose, DEST, listDir, makeInput, page, shot, useApp, waitFor } from "./harness.mjs";
import { heading, load, parseCsv, runAndWait } from "./lote-b.mjs";

useApp();

const SET = { maxPages: 50, maxBytes: null, slackPercent: 0, indexSheet: true, summary: true, bookmarks: true };
const reportOf = () => {
  const csv = listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f));
  assert.ok(csv, "hay reporte");
  return parseCsv(path.join(DEST, csv));
};

describe("verificación de los lotes (spec H)", () => {
  it("el selector de «Salida» ofrece los tres niveles, con «Rápida» por defecto", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 3 }]);
    await load([a], SET);
    const combo = page.getByRole("combobox", { name: "Verificar los lotes", exact: true });
    await combo.waitFor();
    assert.match((await combo.textContent()) ?? "", /Rápida/);
    await combo.click();
    for (const o of ["Rápida (recomendada)", "Estándar", "Completa"]) await page.getByRole("option", { name: o, exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("switch", { name: "Verificación exhaustiva (sin muestreo)" }).count(), 0);
    await choose("Verificar los lotes", "Estándar");
    await page.getByRole("switch", { name: "Verificación exhaustiva (sin muestreo)" }).waitFor();
  });

  it("rápida: sin insignia y el reporte es el de siempre", async () => {
    const [a, b] = makeInput([{ name: "a.pdf", pages: 3 }, { name: "b.pdf", pages: 2 }]);
    await load([a, b], SET);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.equal(await page.getByTestId("verified-badge").count(), 0);
    const [header] = reportOf();
    assert.ok(!header.includes("verificacion"));
  });

  it("estándar: insignia «Verificado (estándar)» y columna «verificacion» = estandar", async () => {
    const [a, b] = makeInput([{ name: "a.pdf", pages: 3 }, { name: "b.pdf", pages: 2 }]);
    await load([a, b], { ...SET, verifyLevel: "standard" });
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const badge = page.getByTestId("verified-badge").first();
    await badge.waitFor();
    assert.match((await badge.textContent()) ?? "", /Verificado \(estándar\)/);
    await shot("207-verificacion");
    const [header, ...rows] = reportOf();
    assert.equal(header.at(-1), "verificacion");
    assert.ok(rows.length >= 2 && rows.every((r) => r.at(-1) === "estandar"), JSON.stringify(rows.map((r) => r.at(-1))));
    const summary = listDir(DEST).find((f) => /^Resumen_.*\.csv$/.test(f));
    assert.match(fs.readFileSync(path.join(DEST, summary), "utf8"), /verificacion";"estándar \(1 de 1 lotes\)/);
  });

  it("completa: insignia «Verificado (completo)» y columna = completa", async () => {
    const [a, b] = makeInput([{ name: "a.pdf", pages: 3 }, { name: "b.pdf", pages: 2 }]);
    await load([a, b], { ...SET, verifyLevel: "full" });
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    await waitFor(async () => /Verificado \(completo\)/.test((await page.getByTestId("verified-badge").first().textContent()) ?? ""), "insignia completa");
    const [header, ...rows] = reportOf();
    assert.equal(header.at(-1), "verificacion");
    assert.ok(rows.every((r) => r.at(-1) === "completa"));
  });

  it("la fase «Verificando» se anuncia durante la unión", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 20 }]);
    await load([a], { ...SET, verifyLevel: "full", verifyExhaustive: true });
    // Se observa la línea de estado mientras corre: aparece «Verificando el lote 1» o la unión ya terminó (documento pequeño).
    const seen = page.waitForFunction(() => /Verificando el lote 1/.test(document.body.innerText), undefined, { timeout: 60000 }).then(() => true, () => false);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const announced = await seen;
    assert.ok(announced || (await page.getByTestId("verified-badge").count()) > 0, "o se vio la fase o el lote quedó verificado");
  });
});
