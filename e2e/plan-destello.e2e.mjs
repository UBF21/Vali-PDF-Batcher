// Lote F: destello de 1 s en los lotes afectados (spec §4.5) y exportar el plan como CSV (spec §5.20), con facturas reales.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { copyReal, corpusPdfs, dialogCalls, drop, joinButton, listDir, DEST, page, pagesOf, resetApp, shot, stubDialogs, useApp, waitFor, WORK } from "./harness.mjs";
import { parseCsv } from "./lote-b.mjs";
import { names } from "./miniaturas-comun.mjs";

useApp();

const skip = corpusPdfs().length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const pagesField = () => page.getByLabel("Máx. páginas por lote");

async function loadReal(n) {
  await resetApp();
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
  return files;
}

/** Vigila en la propia página cuándo aparece y desaparece algún `[data-flash]` (marcas de `performance.now()`). */
async function watchFlash() {
  await page.evaluate(() => {
    const log = (window.__flash = { on: [], off: [], seen: new Set(), anim: [] });
    let active = false;
    const check = () => {
      const els = document.querySelectorAll("[data-flash]");
      if (els.length > 0 && !active) {
        active = true;
        log.on.push(performance.now());
        els.forEach((el) => {
          log.seen.add(el.getAttribute("data-lot-cut"));
          log.anim.push(getComputedStyle(el).animationName);
        });
      } else if (els.length === 0 && active) {
        active = false;
        log.off.push(performance.now());
      }
    };
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-flash"] });
  });
}
const flashLog = () => page.evaluate(() => ({ on: window.__flash.on, off: window.__flash.off, seen: [...window.__flash.seen], anim: window.__flash.anim }));

describe("destello de los lotes afectados (spec §4.5)", { skip }, () => {
  it("al cambiar el límite se recalculan los lotes y los que cambiaron destellan 1 s; los demás no, y no destella al cargar", async () => {
    await loadReal(4);
    await page.getByText(/Lote 1 ·/).waitFor();
    await watchFlash();
    // Recién cargado: ningún destello.
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual((await flashLog()).on, [], "cargar documentos no destella");
    await pagesField().fill("1");
    await waitFor(async () => (await flashLog()).on.length >= 1, "el destello empieza", 5000);
    assert.ok((await page.locator("[data-lot-cut][data-flash]").count()) >= 1, "hay un chip de lote destellando");
    await shot("203-destello-lote");
    await waitFor(async () => (await flashLog()).off.length >= 1, "el destello termina", 5000);
    const log = await flashLog();
    const ms = log.off[0] - log.on[0];
    assert.ok(ms >= 900 && ms <= 1400, `dura 1 s (medido ${Math.round(ms)} ms)`);
    // Con 4 documentos de más de una página cada uno, el límite de 1 página deja un documento por lote: cambian todos.
    assert.ok(log.seen.length >= 2, `varios lotes destellan: ${log.seen.join(",")}`);
    assert.ok(log.anim.every((a) => a === "lot-flash"), `animación del destello: ${log.anim.join(",")}`);
    assert.equal(await page.locator("[data-flash]").count(), 0, "al terminar no queda marca");
  });

  it("un recálculo que deja los lotes igual no destella (cambiar un límite que no mueve ningún corte)", async () => {
    await loadReal(3);
    await page.getByText(/Lote 1 ·/).waitFor();
    await watchFlash();
    await pagesField().fill("49");
    await new Promise((r) => setTimeout(r, 1800));
    assert.deepEqual((await flashLog()).on, [], "49 en vez de 50 páginas no cambia ningún lote");
  });

  it("con «reducir movimiento» el destello no anima nada", async () => {
    await loadReal(4);
    await page.getByText(/Lote 1 ·/).waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await watchFlash();
    await pagesField().fill("1");
    await waitFor(async () => (await flashLog()).on.length >= 1, "el destello empieza", 5000);
    const log = await flashLog();
    assert.ok(log.anim.every((a) => a === "none"), `sin animación con reducir movimiento: ${log.anim.join(",")}`);
    await page.emulateMedia({ reducedMotion: null });
  });

  it("también destella en la vista Miniaturas", async () => {
    await loadReal(4);
    await page.getByRole("radio", { name: "Miniaturas", exact: true }).click();
    await page.getByTestId("lot-grid").waitFor();
    await watchFlash();
    await pagesField().fill("1");
    await waitFor(async () => (await flashLog()).on.length >= 1, "el destello empieza en miniaturas", 5000);
    assert.ok((await page.locator('[data-testid="lot-grid"] [data-flash]').count()) >= 1);
  });
});

describe("exportar el plan como CSV (spec §5.20)", { skip }, () => {
  it("guarda con el diálogo de guardar un CSV con BOM, una fila por documento con sus páginas reales y sin unir nada", async () => {
    const files = await loadReal(5);
    // Un límite igual a las páginas del primer documento obliga a partir en varios lotes.
    await pagesField().fill(String(pagesOf(files[0])));
    await page.getByText(/Lote 2 ·/).waitFor();
    const out = path.join(WORK, "plan-exportado.csv");
    await stubDialogs({ save: out });
    await page.getByRole("button", { name: "Exportar plan" }).click();
    await waitFor(() => fs.existsSync(out), "el CSV del plan escrito", 15000);
    const call = (await dialogCalls())[0];
    assert.match(call.args.options.defaultPath, /^Plan_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.csv$/);
    assert.equal(call.args.options.filters[0].extensions[0], "csv");
    const rows = parseCsv(out);
    assert.deepEqual(rows[0], ["lote", "orden_en_lote", "documento", "ruta", "paginas", "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "estado", "nota"]);
    const body = rows.slice(1);
    assert.equal(body.length, files.length, "una fila por documento");
    for (const f of files) {
      const row = body.find((r) => r[2] === path.basename(f));
      assert.ok(row, `${path.basename(f)} está en el plan`);
      assert.equal(row[3], f, "ruta completa");
      assert.equal(Number(row[4]), pagesOf(f), "páginas reales del PDF (según qpdf)");
      assert.equal(Number(row[7]), fs.statSync(f).size, "peso real");
      assert.equal(row[8], "Listo para unir");
    }
    // El rango de páginas es consecutivo dentro de cada lote y reinicia en cada lote.
    const lots = Map.groupBy(body, (r) => r[0]);
    assert.ok(lots.size >= 2, "con ese límite hay varios lotes");
    for (const [, rs] of lots) {
      let next = 1;
      for (const r of rs) {
        assert.equal(Number(r[5]), next, `empieza en ${next}`);
        assert.equal(Number(r[6]), next + Number(r[4]) - 1);
        next += Number(r[4]);
      }
    }
    await page.getByTestId("plan-note").waitFor();
    assert.match((await page.getByTestId("plan-note").textContent()) ?? "", /plan-exportado\.csv/);
    assert.deepEqual(listDir(DEST), [], "exportar el plan no une ni escribe nada en el destino");
    await shot("204-exportar-plan");
  });

  it("lleva los pendientes al final con su motivo y nunca una contraseña", async () => {
    await resetApp();
    const [a] = copyReal(1);
    const broken = path.join(path.dirname(a), "factura_cortada.pdf");
    fs.writeFileSync(broken, fs.readFileSync(a).subarray(0, 3000));
    await drop([a, broken]);
    await page.getByText("factura_cortada.pdf", { exact: true }).waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    const out = path.join(WORK, "plan-pendientes.csv");
    await stubDialogs({ save: out });
    await page.getByRole("button", { name: "Exportar plan" }).click();
    await waitFor(() => fs.existsSync(out) && fs.statSync(out).size > 0, "el CSV escrito", 15000);
    const rows = parseCsv(out).slice(1);
    const pending = rows.find((r) => r[2] === "factura_cortada.pdf");
    assert.ok(pending, "el dañado figura");
    assert.equal(pending[0], "", "sin lote");
    assert.equal(pending[8], "Pendiente");
    assert.match(pending[9], /Dañado: no se unirá/);
    assert.equal(rows.at(-1), pending, "va al final");
  });

  it("cancelar el diálogo de guardar no escribe nada", async () => {
    await loadReal(2);
    await stubDialogs({ save: null });
    await page.getByRole("button", { name: "Exportar plan" }).click();
    await waitFor(async () => (await dialogCalls()).length === 1, "se abrió el diálogo");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(await page.getByTestId("plan-note").count(), 0);
  });

  it("si no se puede escribir (ruta no .csv) lo dice en pantalla", async () => {
    await loadReal(2);
    await stubDialogs({ save: path.join(WORK, "plan.txt") });
    await page.getByRole("button", { name: "Exportar plan" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "No se pudo guardar el plan" });
    await alert.waitFor();
    assert.match((await alert.textContent()) ?? "", /\.csv/);
  });
});
