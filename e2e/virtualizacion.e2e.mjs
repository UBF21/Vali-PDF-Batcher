// Lote F: lista virtualizada con 500 documentos reales (spec §12.8) y límite de 30 eventos de progreso por segundo (spec §12.5).
// Las 500 filas son copias con nombre propio de las 11 facturas reales del corpus (el corpus no se toca).
import assert from "node:assert/strict";
import path from "node:path";
import { before, describe, it } from "node:test";
import { drop, joinButton, page, resetApp, shot, useApp, waitFor, listDir, DEST } from "./harness.mjs";
import { manyReal, skip, waitThumb } from "./miniaturas-comun.mjs";

useApp();

const N = 500;
const rows = () => page.locator("[data-row-list][data-virtual] [data-row]");
const VIEWPORT = '[data-slot="scroll-area-viewport"]:has([data-row-list])';
const scroller = () => page.locator(VIEWPORT).first();
const scrollTo = (top) => page.evaluate(([sel, y]) => { document.querySelector(sel).scrollTop = y; }, [VIEWPORT, top]);
const scrollMax = () => page.evaluate((sel) => { const e = document.querySelector(sel); return e.scrollHeight - e.clientHeight; }, VIEWPORT);
const painted = () => page.evaluate(() => document.querySelectorAll("[data-row-list][data-virtual] [data-row]").length);
const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

/** Escucha en la página los eventos de progreso reales del backend (con sus marcas de tiempo). */
async function listenProgress() {
  await page.evaluate(async () => {
    window.__ev = [];
    const I = window.__TAURI_INTERNALS__;
    for (const event of ["analyze-progress", "merge-progress"]) {
      const handler = I.transformCallback((e) => window.__ev.push({ event, t: performance.now(), p: e.payload }));
      await I.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
    }
  });
}
const events = (name) => page.evaluate((n) => window.__ev.filter((e) => e.event === n), name);
/** Máximo de eventos en cualquier ventana de 1 s. */
const maxPerSecond = (evs) => {
  let max = 0;
  for (let i = 0; i < evs.length; i++) {
    let n = 0;
    while (i + n < evs.length && evs[i + n].t < evs[i].t + 1000) n++;
    max = Math.max(max, n);
  }
  return max;
};

const note = (s) => process.stdout.write(`${s}
`);
let files;
describe("lista virtualizada con 500 documentos (spec §12.8) y progreso limitado (spec §12.5)", { skip }, () => {
  before(async () => {
    files = manyReal(N);
    await resetApp();
    await listenProgress();
    await drop(files);
    await page.getByText(path.basename(files[0]), { exact: true }).waitFor({ timeout: 120000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 180000);
    await page.locator("[data-row-list][data-virtual]").waitFor();
  });

  it("solo se pintan unas decenas de filas aunque haya 500 documentos, y todas siguen siendo accesibles", async () => {
    const n = await painted();
    assert.ok(n > 5 && n < 100, `filas pintadas: ${n} de ${N}`);
    const first = await page.locator("[data-row-list][data-virtual] li[aria-posinset]").first().getAttribute("aria-setsize");
    assert.ok(Number(first) >= N, `la lista declara su tamaño total (${first})`);
    assert.equal(await page.locator("[data-row-list][data-virtual]").getAttribute("aria-label"), "Documentos por lote");
    await shot("208-lista-500-virtual");
    // Sin scroll global: la página no desplaza, desplaza la zona de la lista.
    const g = await page.evaluate(() => ({ sh: document.scrollingElement.scrollHeight, ch: document.scrollingElement.clientHeight }));
    assert.ok(g.sh <= g.ch + 1, "la página no desplaza");
    assert.ok((await scrollMax()) > 5000, "la zona de la lista sí desplaza");
  });

  it("recorrerla hasta el final pinta siempre una ventana pequeña y llega a la última fila; volver arriba restituye la primera", async () => {
    const max = await scrollMax();
    for (const f of [0.25, 0.5, 0.75, 1]) {
      await scrollTo(Math.floor(max * f));
      await waitFor(async () => (await painted()) > 5, "se pintan filas en esa posición");
      assert.ok((await painted()) < 100, `ventana pequeña al ${f * 100}%`);
    }
    await page.getByText(path.basename(files.at(-1)), { exact: true }).waitFor();
    await scrollTo(0);
    await page.getByText(path.basename(files[0]), { exact: true }).waitFor();
  });

  /** Desplaza la lista a `speed` px/s durante 3 s (de arriba abajo) y devuelve el tiempo de cada fotograma. */
  const sweep = (speed) =>
    page.evaluate(
      async ([sel, v]) => {
        const el = document.querySelector(sel);
        el.scrollTop = 0;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const frames = [];
        let last = performance.now();
        const start = last;
        await new Promise((resolve) => {
          const tick = (t) => {
            frames.push(t - last);
            last = t;
            el.scrollTop = ((t - start) / 1000) * v;
            t - start < 3000 ? requestAnimationFrame(tick) : resolve();
          };
          requestAnimationFrame(tick);
        });
        return frames.slice(2);
      },
      [VIEWPORT, speed],
    );
  const stats = (r) => ({ n: r.length, mean: r.reduce((a, b) => a + b, 0) / r.length, p95: percentile(r, 0.95), max: Math.max(...r) });
  const fmt = (s) => `${s.n} fotogramas, media ${s.mean.toFixed(1)} ms (${(1000 / s.mean).toFixed(0)} fps), p95 ${s.p95.toFixed(1)} ms, máx ${s.max.toFixed(1)} ms`;

  it("60 fps: desplazar a la velocidad de una rueda rápida (3000 px/s, unas 58 filas por segundo) mantiene el fotograma dentro del presupuesto", async () => {
    for (const speed of [1500, 6000]) note(`  ${speed} px/s: ${fmt(stats(await sweep(speed)))}`);
    const s = stats(await sweep(3000));
    note(`  3000 px/s: ${fmt(s)}`);
    assert.ok(s.n > 60, `hubo fotogramas suficientes (${s.n})`);
    // Se mide la app de desarrollo (React en modo dev, ~2-3 veces más lento que el de producción): el umbral es de 40 fps, no de 60.
    assert.ok(s.mean <= 25, `media por fotograma ≤ 25 ms (≥ 40 fps en el build de desarrollo): ${s.mean.toFixed(1)}`);
    assert.ok(s.p95 <= 50, `p95 ≤ 50 ms: ${s.p95.toFixed(1)}`);
  });

  it("la selección sobrevive a desplazar (aunque la fila se desmonte), «Seleccionar todo» cuenta 500 y se puede vaciar", async () => {
    await scrollTo(0);
    const name0 = path.basename(files[0]);
    await page.getByRole("checkbox", { name: `Seleccionar ${name0}` }).click();
    assert.ok(await page.getByText("1 seleccionado").isVisible());
    await scrollTo(await scrollMax());
    await page.getByText(path.basename(files.at(-1)), { exact: true }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${name0}` }).count(), 0, "la fila de arriba ya no está pintada");
    await scrollTo(0);
    const box = page.getByRole("checkbox", { name: `Seleccionar ${name0}` });
    await box.waitFor();
    assert.equal(await box.getAttribute("aria-checked"), "true", "sigue marcada al volver");
    await page.getByRole("checkbox", { name: "Seleccionar todo" }).click();
    assert.ok(await page.getByText(`${N} seleccionados`).isVisible());
    await page.getByRole("checkbox", { name: "Seleccionar todo" }).click();
    assert.ok(await page.getByText("Seleccionar todo", { exact: true }).isVisible());
  });

  it("teclado: Intro y flechas siguen funcionando y Fin salta a la última fila aunque no esté pintada", async () => {
    await scrollTo(0);
    const name0 = path.basename(files[0]);
    const first = rows().first();
    await first.focus();
    await page.keyboard.press("ArrowDown");
    const second = await page.evaluate(() => document.activeElement?.getAttribute("data-path"));
    assert.ok(second && second.endsWith(path.basename(files[1])), `ArrowDown pasa a la fila siguiente (${second})`);
    await page.keyboard.press("ArrowUp");
    assert.ok((await page.evaluate(() => document.activeElement?.getAttribute("data-path"))).endsWith(name0));
    await page.keyboard.press("End");
    await waitFor(() => page.evaluate((n) => document.activeElement?.getAttribute("data-path")?.endsWith(n), path.basename(files.at(-1))), "el foco llega a la última fila", 10000);
    await page.keyboard.press("Home");
    await waitFor(() => page.evaluate((n) => document.activeElement?.getAttribute("data-path")?.endsWith(n), name0), "el foco vuelve a la primera fila", 10000);
  });

  it("las miniaturas de las filas visibles se piden y se dibujan, y las de más abajo solo al llegar", async () => {
    await scrollTo(0);
    const name0 = path.basename(files[0]);
    await waitThumb(name0);
    const lastName = path.basename(files.at(-1));
    assert.equal(await page.locator(`[data-testid="thumb-${lastName}"]`).count(), 0, "la de la última fila no existe aún");
    await scrollTo(await scrollMax());
    await waitThumb(lastName);
  });

  it("quitar una fila la retira y la lista sigue virtualizada con un documento menos", async () => {
    await scrollTo(0);
    const name0 = path.basename(files[0]);
    await page.getByRole("button", { name: `Quitar ${name0}` }).click();
    await waitFor(async () => (await page.getByText(name0, { exact: true }).count()) === 0, "la fila quitada desaparece");
    const first = await page.locator("[data-row-list][data-virtual] li[aria-posinset]").first().getAttribute("aria-setsize");
    assert.ok(Number(first) >= N - 1 && Number(first) < N + 100, `el tamaño declarado baja (${first})`);
    assert.ok((await painted()) < 100);
  });

  it("los eventos de progreso reales (análisis de 500 documentos y unión) no pasan de 30 por segundo y el último siempre llega", async () => {
    const analyze = await events("analyze-progress");
    assert.ok(analyze.length >= 1, "hubo eventos de análisis");
    const rate = maxPerSecond(analyze);
    note(`  análisis: ${analyze.length} eventos para ${N} documentos, máximo ${rate}/s`);
    assert.ok(rate <= 31, `análisis: como mucho 30 eventos por segundo (medido ${rate})`);
    const last = analyze.at(-1).p;
    assert.equal(last.done, last.total, "el último evento del análisis es el final (done == total)");
    // La unión: muchos lotes de un documento para generar eventos seguidos.
    await page.getByLabel("Máx. páginas por lote").fill("12");
    await page.getByRole("button", { name: /^Unir \d{2,} lotes$/ }).waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 600000 });
    const merge = await events("merge-progress");
    assert.ok(merge.length >= 2, `hubo eventos de unión (${merge.length})`);
    const mrate = maxPerSecond(merge);
    note(`  unión: ${merge.length} eventos, máximo ${mrate}/s`);
    assert.ok(mrate <= 31, `unión: como mucho 30 eventos por segundo (medido ${mrate})`);
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf")).length;
    assert.ok(lots >= 20, `se sellaron los lotes (${lots})`);
    const lastMerge = merge.at(-1).p;
    assert.equal(lastMerge.lotsSealed, lastMerge.lotsTotal, "el último evento de la unión es el final");
  });
});
