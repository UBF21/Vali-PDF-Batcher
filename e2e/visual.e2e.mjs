// P11 (spec I §3.11): comparación píxel a píxel de las pantallas canónicas contra las líneas base aprobadas de
// docs/design/baselines/. Claro y oscuro, a 1200×780 y 720×560. `pnpm visual` compara; `pnpm visual:update` aprueba
// (revisión humana del PR). `E2E_VISUAL_ONLY=<regex>` limita las capturas por nombre.
// Determinismo: tamaño y escala fijos por CDP (DPR 1), prefers-reduced-motion forzado, animaciones CSS detenidas, fuentes
// cargadas, barra lateral asentada, sin foco ni ratón encima y regiones dinámicas tapadas ([data-vr-mask]).
// Solo PDFs de práctica sintéticos (nunca el corpus de facturas reales): las líneas base no llevan datos de nadie.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { TEST_PASSWORD, drop, interceptCommands, joinButton, makeInput, page, resetApp, useApp, waitFor } from "./harness.mjs";
import { lab, scrollLab, segments, tab } from "./laboratorio-comun.mjs";
import { closeRulesSheet } from "./ui-helpers.mjs";
import { DIFF_DIR, compareShot, selected, updateRequested } from "./visual.mjs";

useApp();

// Tamaño, escala, tema y movimiento por UNA sesión CDP propia: `page.emulateMedia` de Playwright rehace la emulación de pantalla
// por su lado y la escala volvía a la del sistema (1,25) en la segunda captura.
let cdp = null;
async function emulate(width, height, scheme) {
  cdp ??= await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}
/** Captura por la misma sesión: `page.screenshot` de Playwright deshace la escala emulada al terminar. */
const shoot = async () => Buffer.from((await cdp.send("Page.captureScreenshot", { format: "png" })).data, "base64");
afterEach(async () => {
  if (!cdp) return;
  await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  await cdp.send("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
  await cdp.detach().catch(() => {});
  cdp = null;
});

const SIZES = [
  [1200, 780],
  [720, 560],
];
const THEMES = [
  ["claro", "light"],
  ["oscuro", "dark"],
];
// Siete documentos de páginas distintas: con 50 páginas por lote salen tres lotes con relleno desigual (la gráfica tiene forma).
const DOCS = [12, 30, 8, 45, 20, 5, 16].map((pages, i) => ({ name: `practica-${String(i + 1).padStart(2, "0")}.pdf`, pages }));
const UPDATE = updateRequested();
// Destino de nombre FIJO: el del arnés lleva un sufijo aleatorio (mkdtemp) y, aunque va tapado, su ancho cambia cómo se parte la
// línea del destino en el Historial y movía todo lo de debajo. Se vacía antes de cada pantalla y se borra al terminar.
const VISUAL_DEST = path.join(os.tmpdir(), "vali-visual", "destino");
after(() => fs.rmSync(path.dirname(VISUAL_DEST), { recursive: true, force: true }));
const failures = [];
// Resumen de la corrida (nombre, píxeles distintos): src-tauri/target/visual-diff/report.json, para ver lo cerca que queda del umbral.
const report = [];
after(() => {
  fs.mkdirSync(DIFF_DIR, { recursive: true });
  fs.writeFileSync(path.join(DIFF_DIR, "report.json"), JSON.stringify({ update: UPDATE, at: new Date().toISOString(), captures: report }, null, 2));
});

/** Espera a que la pantalla esté quieta: fuentes, barra lateral asentada, tema aplicado y nada animándose. */
async function settle(dark) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator("[data-slot=sidebar-wrapper][data-settled]").waitFor();
  await waitFor(() => page.evaluate((d) => document.documentElement.classList.contains("dark") === d, dark), "el tema aplicado");
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.mouse.move(1, 1);
  // También las de las sombras (shadow DOM): NumberFlow anima sus dígitos ahí y `document.getAnimations()` no las ve.
  const still = () =>
    page.evaluate(() => {
      const roots = [document, ...[...document.querySelectorAll("*")].map((e) => e.shadowRoot).filter(Boolean)];
      return roots.every((r) => r.getAnimations().every((a) => a.playState !== "running"));
    });
  let quiet = 0;
  // Tres sondeos seguidos sin nada animándose (~450 ms): una animación que aún no arrancó no pasa por quieta.
  await waitFor(async () => ((quiet = (await still()) ? quiet + 1 : 0) >= 3), "sin animaciones en curso", 10000);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined)))));
}

/** Compara una pantalla en los dos temas y los dos tamaños. `prepare` (opcional) se repite tras cada cambio de tamaño. */
async function captureAll(screen, opts = {}) {
  for (const [w, h] of opts.sizes ?? SIZES) {
    for (const [label, scheme] of THEMES) {
      const name = `${screen}-${label}-${w}x${h}`;
      if (!selected(name)) continue;
      await emulate(w, h, scheme);
      // La emulación fija la escala a 1 (WebView2 informa 1.0000000149…: ruido de coma flotante).
      const dpr = await page.evaluate(() => window.devicePixelRatio);
      assert.ok(Math.abs(dpr - 1) < 1e-3, `la comparación exige escala 1 (DPR ${dpr})`);
      await opts.prepare?.();
      await settle(scheme === "dark");
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [w, h], "la ventana tiene el tamaño fijado");
      const res = await compareShot(page, name, { ...opts, capture: shoot });
      report.push({ name, ok: res.ok, diffPixels: res.diffPixels, diffRatio: res.diffRatio });
      if (!res.ok) failures.push(res.reason);
    }
  }
}

/** Sin diferencias en lo comparado hasta ahora (o líneas base aprobadas, con update). */
function assertClean() {
  const now = failures.splice(0);
  assert.deepEqual(now, [], `diferencias visuales:\n${now.join("\n")}`);
}

/** Carga los PDFs de práctica (más los indicados) y espera al plan. */
async function loadPractice(extra = [], settings = {}) {
  fs.rmSync(VISUAL_DEST, { recursive: true, force: true });
  await resetApp({ theme: "system", destination: VISUAL_DEST, ...settings });
  await drop(makeInput([...DOCS, ...extra]));
  await page.getByText("practica-07.pdf", { exact: true }).first().waitFor({ timeout: 60000 });
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir habilitado", 60000);
}

/** Cambia de vista con su atajo (Ctrl+2 Ayuda, Ctrl+3 Perfiles, Ctrl+4 Historial, Ctrl+5 Ajustes): a 720 px la barra lateral está plegada. */
const view = async (key, heading) => {
  await page.keyboard.press(`Control+${key}`);
  await page.getByRole("heading", { level: 1, name: heading }).waitFor();
};
const emit = (event, payload) => page.evaluate(([e, p]) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: e, payload: p }), [event, payload]);

describe("comparación visual de las pantallas canónicas (P11)", () => {
  // El movimiento reducido rige desde ANTES de preparar la pantalla: si no, los números animados (NumberFlow) que cambian al
  // llegar el progreso pueden seguir a medio girar cuando se fija la emulación en `captureAll`.
  beforeEach(() => emulate(SIZES[0][0], SIZES[0][1], THEMES[0][1]));
  it(`principal vacía${UPDATE ? " (aprobando líneas base)" : ""}`, async () => {
    await resetApp({ theme: "system", destination: VISUAL_DEST });
    await captureAll("principal-vacia");
    assertClean();
  });

  it("plan con siete documentos en lista", async () => {
    await loadPractice();
    await captureAll("plan-lista", { prepare: closeRulesSheet });
    assertClean();
  });

  it("plan en miniaturas (rejilla) con las miniaturas cargadas", async () => {
    await loadPractice([], { view: "thumbs" });
    const loaded = () =>
      page.evaluate(() => {
        const imgs = [...document.querySelectorAll("[data-testid^='thumb-'] img")];
        return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      });
    await captureAll("plan-rejilla", { prepare: () => waitFor(loaded, "las miniaturas cargadas", 30000) });
    assertClean();
  });

  it("pendientes: un PDF protegido y uno dañado", async () => {
    await loadPractice([
      { name: "protegido.pdf", pages: 3, encrypt: TEST_PASSWORD },
      { name: "danado.pdf", pages: 4, damage: true },
    ]);
    await page.getByText("protegido.pdf", { exact: true }).first().waitFor();
    await captureAll("pendientes", { prepare: closeRulesSheet });
    assertClean();
  });

  it("uniendo: la escena con un progreso fijo (motor sustituido)", async () => {
    await loadPractice();
    const spy = await interceptCommands(["start_merge"]);
    await joinButton().click();
    const runId = await waitFor(async () => (await spy.calls())[0]?.args?.request?.runId, "la petición de unión");
    // Progreso fijo: lote 2 de 3, uno sellado. Con el motor real, el punto exacto de una pausa no es reproducible.
    await emit("merge-progress", { phase: "merge", lot: 2, lotsTotal: 3, pdfsDone: 4, pagesDone: 95, lotsSealed: 1, pct: 0.55, outcomes: [{ n: 1, status: "sealed" }], runId, paused: false });
    await page.getByText(/Lote 2 de 3/).first().waitFor();
    await captureAll("uniendo");
    await emit("merge-finished", { results: [], cancelled: true, error: null, runId });
    await spy.stop();
    assertClean();
  });

  it("resultado de una unión real, historial, perfiles, ajustes y ayuda", async () => {
    await loadPractice();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    await captureAll("resultado");
    await view(4, "Historial");
    await page.getByText(/3 lotes/).first().waitFor();
    await captureAll("historial");
    await view(3, "Perfiles");
    await captureAll("perfiles");
    await view(5, "Ajustes");
    await captureAll("ajustes");
    await view(2, "Ayuda");
    await captureAll("ayuda");
    assertClean();
  });

  it("Ayuda: laboratorio de ejemplos, en el paso 5 y con el resultado final (1200×780)", async () => {
    await resetApp({ theme: "system", destination: VISUAL_DEST });
    await view(2, "Ayuda");
    await page.getByRole("button", { name: /Ejemplos de lotes/ }).first().click();
    await lab().waitFor();
    // «Adelantar» a mitad (paso 5: un lote sellado y otro abierto con un adelantado) y al final (los tres lotes y el resumen).
    await tab("adelantar").click();
    await segments().nth(4).click();
    await captureAll("ayuda-ejemplos-paso", { sizes: [SIZES[0]], prepare: () => scrollLab("start") });
    await segments().last().click();
    await captureAll("ayuda-ejemplos-final", { sizes: [SIZES[0]], prepare: () => scrollLab("end") });
    assertClean();
  });
});
