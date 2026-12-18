// Rendimiento del laboratorio de ejemplos (spec laboratorio-de-ejemplos §10): reproducir a 2× con 8 documentos mantiene ≥ 55 fps.
// Se miden los fotogramas (requestAnimationFrame) desde el primer paso hasta el resultado final, con las animaciones reales (sin
// «reducir movimiento»): tarjetas volando, partículas, sellos y números. Se informa media, p95 y máximo. Va sobre la interfaz de
// desarrollo (Vite, React en modo desarrollo: es el PEOR caso); con E2E_EXE=<build de producción> mide el empaquetado.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { page, useApp } from "./harness.mjs";
import { lab, openLab, queueCards, resultLots, speed2, tab } from "./laboratorio-comun.mjs";
import { t } from "./laboratorio-referencia.mjs";

useApp();
const MIN_FPS = 55;
const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

/** Registra el tiempo de cada fotograma hasta que aparece el resultado (`ul > li` dentro del laboratorio). */
const recordUntilResult = () =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const frames = [];
        let last = performance.now();
        const tick = (now) => {
          frames.push(now - last);
          last = now;
          const done = document.querySelector("section[tabindex='0'] ul > li");
          if (done || frames.length > 60 * 90) resolve({ frames: frames.slice(2), done: !!done });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );

describe("reproducir a 2× con 8 documentos mantiene ≥ 55 fps", () => {
  for (const id of ["paginas", "adelantar"]) {
    it(`pestaña «${id}»`, async () => {
      await openLab();
      await tab(id).click();
      const add = lab().getByRole("button", { name: t("add") });
      while (await add.isEnabled()) await add.click();
      assert.equal(await queueCards().count(), 8);
      await speed2();
      const running = recordUntilResult();
      await lab().getByRole("button", { name: t("play"), exact: true }).click();
      const { frames, done } = await running;
      assert.ok(done, "la reproducción llegó al final");
      const mean = frames.reduce((a, b) => a + b, 0) / frames.length;
      const fps = 1000 / mean;
      const text = `${id}: ${frames.length} fotogramas en ${(frames.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s, media ${mean.toFixed(2)} ms (${fps.toFixed(1)} fps), p95 ${percentile(frames, 0.95).toFixed(1)} ms, máx ${Math.max(...frames).toFixed(1)} ms; ${(await resultLots()).length} lotes`;
      process.stdout.write(`${text}\n`);
      assert.ok(fps >= MIN_FPS, `≥ ${MIN_FPS} fps: ${text}`);
    });
  }
});
