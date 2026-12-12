// Re-corte por peso real (spec 2026-12-11-recorte-por-peso-real): ventana real, qpdf real y facturas REALES del corpus (copias).
// 1) Se mide cuánto pesa de verdad el lote completo. 2) Con un límite de ese peso menos 1 byte, el plan (por estimación) deja un solo
// lote, el primer intento se pasa y el motor lo re-corta en 1 y 1b. 3) Con el interruptor apagado queda un lote que pesa de más con aviso.
// 4) Un documento solo que pesa de más no se parte: se sella con aviso.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, listDir, page, pagesOf, qpdf, shot, useApp, waitFor } from "./harness.mjs";
import { copies, corpus, heading, load, parseCsv, runAndWait } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 8 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const ALL = [0, 1, 2, 3, 4, 5, 6, 7];
const pdfs = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
/**
 * Copias propias (nunca el corpus) recomprimidas con qpdf: pesan menos que lo que sale de unirlas (el PDF unido añade marcadores,
 * hoja índice y metadatos). Así el peso ESTIMADO del plan (suma de tamaños) cabe en el límite y solo el peso REAL lo supera.
 */
function compact(files) {
  for (const f of files) {
    const tmp = `${f}.opt`;
    qpdf("--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9", f, tmp);
    fs.renameSync(tmp, f);
  }
  return files;
}
const BASE = { maxPages: 500, maxBytes: null, slackPercent: 0, summary: true, indexSheet: true };

/** Peso real (bytes) del lote que sale de unir estos archivos sin límite de peso. */
async function probe(files) {
  await load(files, BASE);
  await runAndWait();
  const out = pdfs();
  assert.equal(out.length, 1, `sin límite sale un solo lote: ${out}`);
  return fs.statSync(path.join(DEST, out[0])).size;
}

describe("re-corte por peso real", { skip }, () => {
  it("un lote que se pasa del límite se re-corta en 1 y 1b, sin avisos, y queda a la vista", async () => {
    const files = compact(copies(ALL));
    const real = await probe(files);
    const limit = real - 1;
    await load(files, { ...BASE, maxBytes: limit });
    await runAndWait();

    await heading("Todo unido correctamente").waitFor();
    assert.equal(await heading("Unión terminada con avisos").count(), 0, "un re-corte exitoso no es un aviso");
    const out = pdfs();
    assert.ok(out.length >= 2, `salen al menos dos partes: ${out}`);
    assert.ok(out.some((f) => /_001_/.test(f)) && out.some((f) => /_001b_/.test(f)), `partes 1 y 1b: ${out}`);
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), [], "ningún .part");
    for (const f of out) assert.ok(fs.statSync(path.join(DEST, f)).size <= limit, `${f} respeta el límite`);
    const pages = out.reduce((a, f) => a + pagesOf(path.join(DEST, f)), 0);
    assert.ok(pages >= 8, "ninguna página se pierde");

    // La interfaz lo deja a la vista: tarjeta, división y explicación; y sin aviso.
    assert.ok((await page.getByText("Re-cortado por peso", { exact: true }).count()) >= 2);
    await page.getByText("Lote 1 → 1 y 1b", { exact: true }).first().waitFor();
    await page.getByText(/Pesaba .* y el límite es .*: se dividió el lote y se volvió a unir/).first().waitFor();
    await page.getByRole("heading", { name: "Re-cortes por peso" }).waitFor();
    await page.getByText(/1 lote re-cortado por peso/).waitFor();
    await shot("170-recorte-por-peso");

    // Reporte CSV: la columna lote lleva 1 y 1b y la nota explica el re-corte; el resumen cuenta los lotes re-cortados.
    const report = listDir(DEST).find((f) => f.startsWith("Reporte_") && f.endsWith(".csv"));
    assert.ok(report, "hay reporte automático");
    const rows = parseCsv(path.join(DEST, report));
    const header = rows[0];
    const col = (r, name) => r[header.indexOf(name)];
    const lots = new Set(rows.slice(1).map((r) => col(r, "lote")));
    assert.ok(lots.has("1") && lots.has("1b"), `lotes del reporte: ${[...lots]}`);
    assert.ok(rows.slice(1).some((r) => /re-cortado por peso: lote 1 → 1 y 1b \(primer intento .* > límite .*; esta parte .*\)/.test(col(r, "nota"))));
    const summary = listDir(DEST).find((f) => f.startsWith("Resumen_") && f.endsWith(".csv"));
    const kv = new Map(parseCsv(path.join(DEST, summary)).map((r) => [r[0], r[1]]));
    assert.equal(kv.get("lotes_recortados"), "1");
    assert.equal(kv.get("recorte_por_peso"), "sí");
  });

  it("con el interruptor apagado el lote se sella entero, pesa de más y sale con aviso", async () => {
    const files = compact(copies(ALL));
    const real = await probe(files);
    await load(files, { ...BASE, maxBytes: real - 1, recutByWeight: false });
    await runAndWait();
    await heading("Unión terminada con avisos").waitFor();
    assert.equal(pdfs().length, 1, "un solo archivo");
    assert.equal(await page.getByText("Re-cortado por peso", { exact: true }).count(), 0);
    await page.getByText(/está desactivado en las reglas/).first().waitFor();
  });

  it("un documento solo que pesa de más no se parte: se sella con aviso", async () => {
    const files = compact(copies([0]));
    const real = await probe(files);
    await load(files, { ...BASE, maxBytes: real - 1 });
    await runAndWait();
    await heading("Unión terminada con avisos").waitFor();
    assert.equal(pdfs().length, 1);
    await page.getByText(/tiene un solo documento y no se parte/).first().waitFor();
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
  });

  it("el interruptor vive en Límites › Más opciones y solo se puede usar con límite de peso", async () => {
    await load(copies([0, 1]), { ...BASE });
    await page.getByRole("button", { name: "Más opciones" }).click();
    const sw = page.getByRole("switch", { name: "Re-cortar por peso real" });
    await sw.waitFor();
    assert.equal(await sw.isDisabled(), true, "sin límite de peso está deshabilitado");
    await waitFor(async () => (await joinButton2().isEnabled()) === true, "Unir habilitado");
  });
});

const joinButton2 = () => page.getByRole("button", { name: /^Unir/ });
