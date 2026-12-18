// Referencias del e2e del laboratorio de ejemplos: textos reales de los catálogos, planificador de referencia (independiente del
// modelo de la app) y generador del «Aleatorio».
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./harness.mjs";

// ---------------------------------------------------------------------------------------------------------------------------------
// Textos: se leen de los catálogos reales (es/en), con una interpolación mínima ({{x}} y el plural «_other»).
// ---------------------------------------------------------------------------------------------------------------------------------
const CAT = Object.fromEntries(["es", "en"].map((l) => [l, JSON.parse(fs.readFileSync(path.join(ROOT, "src", "locales", `${l}.json`), "utf8"))]));
const DOCS_CAT = Object.fromEntries(["es", "en"].map((l) => [l, JSON.parse(fs.readFileSync(path.join(ROOT, "src", "locales", `${l}.docs.json`), "utf8"))]));
let lang = "es";
export const setLang = (l) => { lang = l; };
export const getLang = () => lang;
export function t(key, params = {}) {
  const get = (k) => k.split(".").reduce((o, p) => o?.[p], CAT[lang].examples);
  const text = get(key) ?? get(`${key}_other`);
  assert.equal(typeof text, "string", `falta examples.${key}`);
  return text.replace(/\{\{(\w+)(?:, number)?\}\}/g, (_, name) => String(params[name] ?? ""));
}
export const helpui = (k) => CAT[lang].helpui[k];
export const TOPIC = () => DOCS_CAT[lang].docs.topic.ejemplos.title;
export const TABS = ["paginas", "peso", "adelantar", "grande", "ultimo"];

// ---------------------------------------------------------------------------------------------------------------------------------
// Planificador de referencia (independiente del modelo de la app)
// ---------------------------------------------------------------------------------------------------------------------------------
/** Piezas de un documento que excede: páginas enteras equilibradas (las primeras llevan el resto), como `expand_splits`. */
const pieces = (v, cap, split) => {
  if (!split || v <= cap) return [v];
  const n = Math.ceil(v / cap);
  return Array.from({ length: n }, (_, i) => Math.floor(v / n) + (i < v % n ? 1 : 0));
};
/** Índice (en la cola) del primero de los `k` siguientes que cabe y no excede solo, o -1. */
const jumpTo = (queue, acc, eff, cap, k) => (k > 0 ? queue.slice(1, k + 1).findIndex((x) => acc + x <= eff + 1e-9 && x <= cap) + 1 || -1 : -1);

/** Lotes (suma de cada uno) para `vals` con tope `cap`; `slack` = holgura (0,05 en peso), `k` = adelantar, `split` = partir grandes. */
export function reference(vals, cap, { slack = 0, k = 0, split = false } = {}) {
  const queue = vals.flatMap((v) => pieces(v, cap, split));
  const eff = cap * (1 - slack);
  const lots = [];
  let acc = 0;
  const seal = () => {
    if (acc > 0) lots.push(Math.round(acc * 100) / 100);
    acc = 0;
  };
  while (queue.length) {
    const fits = acc === 0 || acc + queue[0] <= eff + 1e-9;
    const at = queue[0] > cap ? 0 : fits ? 0 : jumpTo(queue, acc, eff, cap, k);
    if (queue[0] > cap) {
      seal();
      lots.push(queue.shift());
    } else if (at >= 0) acc += queue.splice(at, 1)[0];
    else seal();
  }
  seal();
  return lots;
}
export const DEFAULTS = {
  paginas: { cap: 25, vals: [10, 8, 9, 3, 20, 5], opts: {}, expected: [18, 12, 25] },
  peso: { cap: 12, vals: [6.2, 4.1, 5.5, 1.8, 9.4, 2.7], opts: { slack: 0.05 }, expected: [10.3, 7.3, 9.4, 2.7] },
  adelantar: { cap: 50, vals: [30, 22, 18, 12, 25, 8, 15], opts: { k: 3 }, expected: [48, 42, 40] },
  grande: { cap: 25, vals: [12, 60, 8], opts: { split: true }, expected: [12, 20, 20, 20, 8] },
  ultimo: { cap: 25, vals: [9, 7, 8, 6, 10, 3], opts: {}, expected: [24, 19] },
};
// Generador del «Aleatorio» (mismo congruencial del boceto, replicado a propósito).
const roundTo = (v, step) => Math.round(Math.round(v / step) * step * 100) / 100;
export function randomVals(cap, seed, unit) {
  const step = unit === "pages" ? 1 : 0.5;
  let s = 7 + seed * 13;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  return Array.from({ length: 6 }, () => roundTo(Math.min(999, Math.max(step, roundTo(cap * (0.1 + rnd() * 0.7), step))), unit === "pages" ? 1 : 0.1));
}

