// Rendimiento de la lista virtualizada (spec §12.8: 60 fps con 500 filas) medido en el BUILD DE PRODUCCIÓN: el binario de
// `target/release` lleva la interfaz empaquetada (React sin modo desarrollo) y se maneja por CDP igual que el resto de e2e.
// Umbrales de producción, sin rebajar: media ≥ 58 fps (≤ 17,24 ms por fotograma) y p95 ≤ 20 ms, desplazando sin parar durante 3 s.
// Requiere `pnpm tauri build --no-bundle` (o `cargo build --release`). Si falta el binario, la prueba se salta con su motivo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";
import { drop, joinButton, page, RELEASE_EXE, resetApp, useApp, waitFor } from "./harness.mjs";
import { manyReal, skip as noCorpus } from "./miniaturas-comun.mjs";

const N = 500;
const skip = noCorpus || (fs.existsSync(RELEASE_EXE) ? false : `falta el build de producción (${RELEASE_EXE})`);
useApp({ exe: RELEASE_EXE });

const VIEWPORT = '[data-slot="scroll-area-viewport"]:has([data-row-list])';
const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const note = (s) => process.stdout.write(`${s}\n`);

/** Desplaza la lista `speed` px/s durante 3 s (de arriba abajo, sin parar) y devuelve el tiempo de cada fotograma. */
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
const fmt = (s) => `${s.n} fotogramas, media ${s.mean.toFixed(2)} ms (${(1000 / s.mean).toFixed(1)} fps), p95 ${s.p95.toFixed(1)} ms, máx ${s.max.toFixed(1)} ms`;

describe("60 fps con 500 filas virtualizadas, build de producción (spec §12.8)", { skip }, () => {
  before(async () => {
    const files = manyReal(N);
    await resetApp();
    await drop(files);
    await page.getByText(path.basename(files[0]), { exact: true }).waitFor({ timeout: 120000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 180000);
    await page.locator("[data-row-list][data-virtual]").waitFor();
    // Con miniaturas cargándose y la lista ya estable, como en uso real.
    await new Promise((r) => setTimeout(r, 2000));
  });

  it("es el build de producción (React sin modo desarrollo)", async () => {
    assert.ok(page.url().startsWith("http://tauri.localhost"), `interfaz empaquetada (${page.url()})`);
  });

  it("desplazar sin parar a 3000 px/s (unas 58 filas por segundo): media ≥ 58 fps y p95 ≤ 20 ms", async () => {
    await sweep(3000); // calentamiento: el JIT y las primeras miniaturas
    for (const speed of [1500, 6000]) note(`  ${speed} px/s: ${fmt(stats(await sweep(speed)))}`);
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const s = stats(await sweep(3000));
      note(`  3000 px/s (pasada ${i + 1}): ${fmt(s)}`);
      runs.push(s);
    }
    for (const s of runs) {
      assert.ok(s.n > 150, `fotogramas suficientes (${s.n})`);
      assert.ok(1000 / s.mean >= 58, `media ≥ 58 fps: ${(1000 / s.mean).toFixed(1)} fps`);
      assert.ok(s.p95 <= 20, `p95 ≤ 20 ms: ${s.p95.toFixed(1)}`);
    }
  });
});
