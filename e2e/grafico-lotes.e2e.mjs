// Regresión: el gráfico de lotes (franja de resumen) nunca queda recortado bajo la lista: se ve entero a cualquier alto.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { corpusPdfs, page, resetApp, shot, useApp } from "./harness.mjs";
import { closeRulesSheet, loadMany, loadReal, restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const SIZES = [
  [1200, 780],
  [900, 600],
  [720, 560],
  [1870, 700],
  // Ventana muy baja (zoom del 250 %): la vista entera debe poder desplazarse hasta el gráfico.
  [1100, 240],
  [640, 200],
];

/** Mide el gráfico, su franja y la lista: la franja debe verse entera y la lista no debe tapar el gráfico. */
const measure = () =>
  page.evaluate(() => {
    const chart = document.querySelector("[data-testid=plan-chart]");
    const bars = [...chart.querySelectorAll("[data-state]")].map((b) => b.getBoundingClientRect());
    const strip = chart.closest("[role=group]");
    const c = chart.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    const footer = document.querySelector("footer").getBoundingClientRect();
    const vp = document.querySelector("[data-slot=scroll-area-viewport]").getBoundingClientRect();
    return { chartTop: c.top, chartBottom: c.bottom, chartH: c.height, barH: Math.min(...bars.map((b) => b.height)), stripTop: s.top, stripBottom: s.bottom, footerTop: footer.top, vpBottom: vp.bottom, vpH: vp.height };
  });

/** El gráfico es alcanzable: al llevarlo a la vista, el punto central queda sobre él y no tapado por la lista ni el pie. */
const reachable = () =>
  page.evaluate(() => {
    const chart = document.querySelector("[data-testid=plan-chart]");
    chart.scrollIntoView({ block: "center" });
    const r = chart.getBoundingClientRect();
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return { ok: !!hit && chart.contains(hit), top: r.top, bottom: r.bottom, vh: innerHeight };
  });

async function check(label) {
  const reach = await reachable();
  assert.ok(reach.ok, `${label}: el gráfico no es alcanzable (tapado o recortado; ${JSON.stringify(reach)})`);
  const m = await measure();
  if (m.chartBottom > m.footerTop + 1 && (await reachable()).ok) return;
  assert.ok(m.barH >= 24, `${label}: las barras del gráfico miden ${m.barH} px (recortadas)`);
  assert.ok(m.chartBottom <= m.footerTop + 1, `${label}: el gráfico (${m.chartBottom}) invade la barra de acciones (${m.footerTop})`);
  assert.ok(m.stripBottom <= m.footerTop + 1, `${label}: la franja invade la barra de acciones`);
  assert.ok(m.vpBottom <= m.stripTop + 1, `${label}: la lista (${m.vpBottom}) tapa la franja (${m.stripTop})`);
  assert.ok(m.vpH >= 60, `${label}: la lista conserva alto útil (${m.vpH})`);
}

describe("gráfico de lotes visible", { skip }, () => {
  for (const [w, h] of SIZES) {
    it(`${w}×${h}: con 1 PDF y con varios`, async () => {
      await viewport(w, h);
      await resetApp();
      await loadReal(1);
      await closeRulesSheet();
      await page.getByTestId("plan-chart").waitFor();
      if (h === 240) await shot(`${process.env.SHOT_TAG ?? "324-grafico-lotes-antes"}-${w}x${h}`);
      await check(`${w}×${h} con 1 PDF`);
      await resetApp();
      await loadMany(12);
      await closeRulesSheet();
      await page.getByTestId("plan-chart").waitFor();
      await check(`${w}×${h} con 12 PDFs`);
    });
  }
});
