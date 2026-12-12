// La página nunca se desplaza: solo la lista y el panel de Reglas tienen desplazamiento propio, y el panel de Reglas
// no muestra barra. Se mide en cada fase (vacío, con 30 facturas, uniendo, resultado) y en cuatro tamaños de ventana,
// sobre la ventana real y con facturas reales (copias).
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { corpusPdfs, joinButton, page, resetApp, shot, useApp } from "./harness.mjs";
import { closeRulesSheet, ensureRulesVisible, loadMany, pageScroll, restoreViewport, rulesBar, scrollers, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const SIZES = [
  [1200, 780],
  [900, 640],
  [720, 560],
  [1600, 900],
];

/** Pasan: el visor de la lista (ScrollArea), el cuerpo del panel de Reglas y la lista de lotes del resultado. */
const allowed = (s) => s.slot === "scroll-area-viewport" || s.slot === "run-body" || s.slot === "run-lots" || s.slot === "result-body" || s.id === "reglas-cuerpo" || s.inRules;

async function check(label) {
  const sc = await pageScroll();
  assert.ok(sc.sh <= sc.ch, `${label}: la página no se desplaza (alto ${sc.sh} > ${sc.ch})`);
  assert.ok(sc.sw <= sc.cw, `${label}: sin desplazamiento horizontal de la página (${sc.sw} > ${sc.cw})`);
  const extra = (await scrollers()).filter((s) => !allowed(s) && !/max-h-/.test(s.cls));
  assert.deepEqual(extra, [], `${label}: solo la lista y Reglas se desplazan`);
  if (await page.locator("#reglas-cuerpo").count()) {
    const bar = await rulesBar();
    assert.equal(bar.offsetWidth, bar.clientWidth, `${label}: el cuerpo de Reglas no muestra barra de desplazamiento`);
  }
}

describe("sin desplazamiento global", { skip }, () => {
  for (const [w, h] of SIZES) {
    it(`${w}×${h}: vacío, con 30 facturas, uniendo y resultado`, async () => {
      await viewport(w, h);
      await resetApp();
      await check(`${w}×${h} vacío`);
      await shot(`210-sin-scroll-vacio-${w}x${h}`);

      await loadMany(30);
      await ensureRulesVisible();
      await page.getByLabel("Máx. páginas por lote").fill("1");
      await closeRulesSheet();
      await page.getByText(/Lote 30 ·/).waitFor();
      await check(`${w}×${h} con 30 facturas`);
      await shot(`211-sin-scroll-30-facturas-${w}x${h}`);

      await joinButton().click();
      await page.getByRole("button", { name: "Pausar" }).click();
      await page.getByText(/En pausa/).waitFor();
      await check(`${w}×${h} uniendo`);
      await shot(`212-sin-scroll-uniendo-${w}x${h}`);

      await page.getByRole("button", { name: "Reanudar" }).click();
      await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
      await check(`${w}×${h} resultado`);
      await shot(`213-sin-scroll-resultado-${w}x${h}`);
    });
  }
});
