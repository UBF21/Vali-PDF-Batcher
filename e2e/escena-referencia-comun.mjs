// Utilidades del e2e `escena-referencia` (referencia 02): guion de progreso con el motor sustituido, registro de animaciones,
// medidas del DOM y de fotogramas. Ver la cabecera de `escena-referencia.e2e.mjs`.
import assert from "node:assert/strict";
import { drop, interceptCommands, joinButton, makeInput, page, resetApp, waitFor } from "./harness.mjs";

// Tres lotes con 50 páginas por lote: L1 = 12+30+8 (50), L2 = 45, L3 = 20+5+16 (41). 7 documentos, 136 páginas.
export const DOCS = [12, 30, 8, 45, 20, 5, 16].map((pages, i) => ({ name: `ref02-${String(i + 1).padStart(2, "0")}.pdf`, pages }));
export const PAGES = [50, 45, 41];
/** Tolerancia de la spec I §3.11 para medidas tomadas de la referencia. */
export const TOL = 8;
export const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: ${Number(got).toFixed(1)} (referencia ${want} ± ${tol})`);
export const note = (s) => process.stdout.write(`  ${s}\n`);

const emit = (event, payload) => page.evaluate(([e, p]) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: e, payload: p }), [event, payload]);
let runId = null;
export const sealedUpTo = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, status: "sealed" }));
/** Emite un evento de progreso de la corrida interceptada. */
export const progress = (o) => emit("merge-progress", { lot: 0, lotsTotal: 3, pdfsDone: 0, pagesDone: 0, lotsSealed: 0, pct: 0, outcomes: [], paused: false, runId, ...o });
/** Progreso del motor en una fase de cierre (save, originals, reports) con los tres lotes sellados. */
export const closingPhase = (phase, pct) => progress({ phase, lot: 3, pdfsDone: 7, pagesDone: 136, lotsSealed: 3, pct, outcomes: sealedUpTo(3) });
export const finished = () =>
  emit("merge-finished", {
    results: PAGES.map((pages, i) => ({ n: i + 1, file: `C:/destino/Lote_00${i + 1}.pdf`, pages, bytes: 4096, status: "sealed", error: null })),
    cancelled: false,
    error: null,
    runId,
  });

/** Firma del estado visible: cierre, «Guardar», título de la tarjeta, verificaciones y si ya está el resultado. */
function signature() {
  const stage = document.querySelector("[data-testid=run-stage]");
  const steps = [...document.querySelectorAll("[data-step]")].map((s) => s.getAttribute("data-state")).join(",");
  const result = [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Nuevo lote");
  return [stage?.getAttribute("data-closing") ?? "-", document.querySelector("[data-testid=run-save]") ? "save" : "-", document.querySelector("[data-testid=run-card] b")?.textContent ?? "-", steps, String(result)].join("|");
}

/** (En la página) registra cada `Element.animate` (clase, llave, duración, retraso, instante) y cada cambio de la firma visible. */
function installRecorder(sigSrc) {
  const sig = new Function(`return (${sigSrc})()`);
  window.__anims = [];
  window.__marks = [];
  const orig = window.__origAnimate ?? Element.prototype.animate;
  window.__origAnimate = orig;
  Element.prototype.animate = function (frames, o) {
    const t = typeof o === "number" ? { duration: o } : (o ?? {});
    window.__anims.push({ cls: String(this.className ?? ""), key: this.getAttribute?.("data-key") ?? null, duration: t.duration, delay: t.delay ?? 0, at: performance.now() });
    return orig.call(this, frames, o);
  };
  const onChange = () => window.__marks.at(-1)?.what !== sig() && window.__marks.push({ what: sig(), at: performance.now() });
  new MutationObserver(onChange).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
}
const record = () => page.evaluate(installRecorder, signature.toString());

export const anims = (re) => page.evaluate((src) => window.__anims.filter((a) => new RegExp(src).test(a.cls)), re);
export const now = () => page.evaluate(() => performance.now());
/** Milisegundos desde `t` hasta la primera firma que cumple `field[i] === value`. */
export const markAfter = (t, i, value) => page.evaluate(([t0, k, v]) => window.__marks.find((m) => m.at > t0 && m.what.split("|")[k] === v)?.at - t0, [t, i, value]);
export const marksSince = (t) => page.evaluate((t0) => window.__marks.filter((m) => m.at >= t0).map((m) => ({ at: m.at - t0, what: m.what })), t);

/** Carga los PDFs de práctica, une con el motor sustituido y devuelve el espía cuando el panel espera el progreso. */
export async function startScripted(settings = {}) {
  // Límite de 50 páginas por ajuste (a 720×560 las reglas están plegadas en un panel lateral).
  await resetApp({ theme: "light", originals: "move", maxPages: 50, ...settings });
  await drop(makeInput(DOCS));
  await page.getByText("ref02-07.pdf", { exact: true }).first().waitFor({ timeout: 60000 });
  await page.getByText(/Lote 3 ·/).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir habilitado", 60000);
  const spy = await interceptCommands(["start_merge"]);
  await record();
  await joinButton().click();
  runId = await waitFor(async () => (await spy.calls())[0]?.args?.request?.runId, "la petición de unión");
  return spy;
}

const box = (e) => {
  const r = e.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
};
export const rect = (sel) => page.evaluate(([s, f]) => { const e = document.querySelector(s); return e ? new Function(`return (${f})`)()(e) : null; }, [sel, box.toString()]);
export const rects = (sel) => page.evaluate(([s, f]) => [...document.querySelectorAll(s)].map(new Function(`return (${f})`)()), [sel, box.toString()]);
export const css = (sel, props) => page.evaluate(([s, p]) => { const cs = getComputedStyle(document.querySelector(s)); return Object.fromEntries(p.map((k) => [k, cs.getPropertyValue(k)])); }, [sel, props]);
/** Animaciones CSS de un selector (incluye pseudo-elementos ::before/::after): nombre, duración y retraso efectivos. */
export const cssAnims = (sel) =>
  page.evaluate((s) => {
    const els = new Set(document.querySelectorAll(s));
    return document.getAnimations().filter((a) => els.has(a.effect?.target)).map((a) => ({ name: a.animationName, pseudo: a.effect.pseudoElement ?? null, duration: a.effect.getTiming().duration, delay: a.effect.getTiming().delay }));
  }, sel);

/** (En la página) tiempo de cada fotograma (requestAnimationFrame) durante `dur` ms. */
function sampleFrames(dur) {
  const out = [];
  let last = performance.now();
  const start = last;
  return new Promise((resolve) => {
    const tick = (t) => (out.push(t - last), (last = t), t - start < dur ? requestAnimationFrame(tick) : resolve(out.slice(2)));
    requestAnimationFrame(tick);
  });
}
export const frames = (ms) => page.evaluate(sampleFrames, ms);
export const fps = (xs) => ({ n: xs.length, mean: xs.reduce((a, b) => a + b, 0) / xs.length, p95: [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] });
export const fmtFps = (s) => `${s.n} fotogramas, media ${s.mean.toFixed(2)} ms (${(1000 / s.mean).toFixed(1)} fps), p95 ${s.p95.toFixed(1)} ms`;

/**
 * Anota las mutaciones del DOM del panel FUERA de la superposición de vuelos y del reloj (transcurrido y «faltan ~», que cambian
 * una vez por segundo y van marcados `data-vr-mask`), con su instante.
 */
export const watchMutations = () =>
  page.evaluate(() => {
    window.__muts = [];
    const panel = document.querySelector("[data-testid=run-panel]");
    const skip = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest?.("[data-testid=run-stage] > div.pointer-events-none, [data-vr-mask]");
    window.__mutObs?.disconnect();
    window.__mutObs = new MutationObserver((ms) => ms.forEach((m) => skip(m.target) || window.__muts.push({ at: performance.now(), type: m.type, attr: m.attributeName, target: String(m.target.className ?? m.target.nodeName).slice(0, 60) })));
    window.__mutObs.observe(panel, { subtree: true, childList: true, attributes: true, characterData: true });
  });
export const mutationsAfter = (t) => page.evaluate((t0) => window.__muts.filter((m) => m.at > t0), t);

/** Estado de cada verificación de «Guardar» (`lots:active originals:pending …`). */
export const saveStates = () => page.evaluate(() => [...document.querySelectorAll("[data-step]")].map((s) => `${s.getAttribute("data-step")}:${s.getAttribute("data-state")}`).join(" "));
/**
 * Animaciones en curso dentro del panel de la unión que DURAN algo (vacío con movimiento reducido). Las transiciones que el CSS
 * global reduce a 0,01 ms (`prefers-reduced-motion`) son cambios instantáneos de color o tamaño, no movimiento: no cuentan.
 */
export const runningInPanel = () =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === "running" && a.effect?.target?.closest?.("[data-testid=run-panel]") && a.effect.getTiming().duration > 1)
      .map((a) => `${a.constructor.name}:${a.animationName ?? a.transitionProperty}:${a.effect.target.tagName}.${a.effect.target.getAttribute("class")}:${a.effect.getTiming().duration}`));
