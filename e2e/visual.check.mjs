// Prueba pura (sin app ni puerto CDP) del comparador visual: node --test e2e/visual.check.mjs
// PNG sintéticos hechos con pngjs: iguales → 0; un píxel distinto bajo el umbral → pasa; bloque distinto → falla y escribe el
// diff; máscara aplicada; tamaños distintos; sin línea base; aprobación con update.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { PNG } from "pngjs";
import { DEFAULTS, MASK_RGBA, checkCapture, clampRect, compareImages, paintMasks, selected, sideBySide, updateRequested } from "./visual.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "visual-check-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Imagen de `w`×`h` de un color, con un bloque opcional de otro color. */
function img(w, h, rgb = [240, 240, 240], block = null) {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  if (block) paintRect(p, block);
  return p;
}
function paintRect(p, { x, y, width, height, rgb }) {
  for (let yy = y; yy < y + height; yy++) for (let xx = x; xx < x + width; xx++) p.data.set([...rgb, 255], (yy * p.width + xx) * 4);
}
const buf = (p) => PNG.sync.write(p);
let n = 0;
const dirs = () => {
  const base = path.join(TMP, `c${++n}`);
  return { baselines: path.join(base, "base"), diffDir: path.join(base, "diff") };
};

describe("compareImages", () => {
  it("dos imágenes iguales: 0 píxeles distintos", () => {
    const r = compareImages(img(50, 40), img(50, 40));
    assert.equal(r.diffPixels, 0);
    assert.equal(r.ok, true);
  });
  it("un píxel distinto queda bajo el umbral de área (0,02 %) y pasa", () => {
    const r = compareImages(img(100, 100), img(100, 100, [240, 240, 240], { x: 5, y: 5, width: 1, height: 1, rgb: [0, 0, 0] }));
    assert.equal(r.diffPixels, 1);
    assert.equal(r.ok, true);
  });
  it("un cambio de color muy leve no cuenta (tolerancia YIQ 0,1)", () => {
    const r = compareImages(img(40, 40, [240, 240, 240]), img(40, 40, [236, 236, 236]));
    assert.equal(r.diffPixels, 0);
  });
  it("un bloque distinto supera el umbral y falla", () => {
    const r = compareImages(img(100, 100), img(100, 100, [240, 240, 240], { x: 10, y: 10, width: 10, height: 10, rgb: [200, 0, 40] }));
    assert.equal(r.ok, false);
    assert.equal(r.diffPixels, 100);
    assert.equal(r.diffRatio, 0.01);
  });
  it("el umbral de área se puede subir por captura", () => {
    const b = img(100, 100, [240, 240, 240], { x: 10, y: 10, width: 10, height: 10, rgb: [200, 0, 40] });
    assert.equal(compareImages(img(100, 100), b, { maxDiffRatio: 0.02 }).ok, true);
  });
  it("tamaños distintos: falla sin comparar (diffRatio 1)", () => {
    const r = compareImages(img(100, 100), img(100, 99));
    assert.equal(r.ok, false);
    assert.equal(r.sizeMismatch, true);
    assert.equal(r.diffRatio, 1);
  });
  it("valores por defecto: tolerancia YIQ 0,1 (spec) y 0,02 % de área (medido: ruido 0)", () => {
    assert.deepEqual({ ...DEFAULTS }, { threshold: 0.1, maxDiffRatio: 0.0002 });
  });
  it("con 0,02 %: 2 píxeles de 10 000 pasan, 3 fallan", () => {
    const two = img(100, 100, [240, 240, 240], { x: 0, y: 0, width: 2, height: 1, rgb: [0, 0, 0] });
    const three = img(100, 100, [240, 240, 240], { x: 0, y: 0, width: 3, height: 1, rgb: [0, 0, 0] });
    assert.equal(compareImages(img(100, 100), two).ok, true);
    assert.equal(compareImages(img(100, 100), three).ok, false);
  });
});

describe("máscaras", () => {
  it("clampRect redondea hacia fuera y recorta a la imagen; vacío → null", () => {
    assert.deepEqual(clampRect({ x: 1.4, y: 2.6, width: 3.2, height: 1 }, 10, 10), { x0: 1, y0: 2, x1: 5, y1: 4 });
    assert.deepEqual(clampRect({ x: -5, y: 8, width: 20, height: 20 }, 10, 10), { x0: 0, y0: 8, x1: 10, y1: 10 });
    assert.equal(clampRect({ x: 20, y: 0, width: 5, height: 5 }, 10, 10), null);
  });
  it("paintMasks pinta de gris sólido y una región dinámica deja de contar", () => {
    const a = img(100, 100, [240, 240, 240], { x: 0, y: 0, width: 30, height: 10, rgb: [0, 0, 0] });
    const b = img(100, 100, [240, 240, 240], { x: 0, y: 0, width: 30, height: 10, rgb: [0, 120, 0] });
    const masks = [{ x: 0, y: 0, width: 30, height: 10 }];
    assert.equal(compareImages(a, b).ok, false);
    paintMasks(a, masks);
    paintMasks(b, masks);
    assert.deepEqual([...a.data.subarray(0, 4)], [...MASK_RGBA]);
    assert.equal(compareImages(a, b).diffPixels, 0);
  });
});

describe("sideBySide", () => {
  it("pone las imágenes en fila con el alto mayor", () => {
    const out = sideBySide([img(10, 5, [1, 2, 3]), img(20, 8), null]);
    assert.equal(out.width, 30);
    assert.equal(out.height, 8);
    assert.deepEqual([...out.data.subarray(0, 4)], [1, 2, 3, 255]);
  });
});

describe("checkCapture (archivos)", () => {
  it("sin línea base y sin update: falla con el motivo y no la crea", () => {
    const d = dirs();
    const r = checkCapture("x", buf(img(20, 20)), d);
    assert.equal(r.ok, false);
    assert.equal(r.missing, true);
    assert.match(r.reason, /pnpm visual:update/);
    assert.equal(fs.existsSync(path.join(d.baselines, "x.png")), false);
  });
  it("con update aprueba la captura (ya enmascarada) y luego compara limpia", () => {
    const d = dirs();
    const masks = [{ x: 0, y: 0, width: 5, height: 5 }];
    assert.equal(checkCapture("x", buf(img(20, 20)), { ...d, masks, update: true }).updated, true);
    const saved = PNG.sync.read(fs.readFileSync(path.join(d.baselines, "x.png")));
    assert.deepEqual([...saved.data.subarray(0, 4)], [...MASK_RGBA], "la línea base guarda las regiones dinámicas tapadas");
    const again = checkCapture("x", buf(img(20, 20, [240, 240, 240], { x: 0, y: 0, width: 5, height: 5, rgb: [0, 0, 0] })), { ...d, masks });
    assert.equal(again.ok, true);
    assert.equal(again.diffPixels, 0);
  });
  it("un bloque distinto falla y escribe actual | base | diferencias", () => {
    const d = dirs();
    checkCapture("y", buf(img(40, 40)), { ...d, update: true });
    const r = checkCapture("y", buf(img(40, 40, [240, 240, 240], { x: 0, y: 0, width: 10, height: 10, rgb: [200, 0, 40] })), d);
    assert.equal(r.ok, false);
    assert.match(r.reason, /6\.250 % de píxeles distintos \(100\)/);
    const diff = PNG.sync.read(fs.readFileSync(path.join(d.diffDir, "y.diff.png")));
    assert.equal(diff.width, 120);
    assert.ok(fs.existsSync(path.join(d.diffDir, "y.actual.png")));
  });
  it("una comparación limpia borra el diff y la captura de una corrida anterior", () => {
    const d = dirs();
    checkCapture("z", buf(img(40, 40)), { ...d, update: true });
    checkCapture("z", buf(img(40, 40, [240, 240, 240], { x: 0, y: 0, width: 10, height: 10, rgb: [0, 0, 0] })), d);
    assert.ok(fs.existsSync(path.join(d.diffDir, "z.diff.png")));
    assert.equal(checkCapture("z", buf(img(40, 40)), d).ok, true);
    assert.equal(fs.existsSync(path.join(d.diffDir, "z.diff.png")), false);
    assert.equal(fs.existsSync(path.join(d.diffDir, "z.actual.png")), false);
  });
});

describe("modo de la corrida", () => {
  it("update: con pnpm visual:update o E2E_UPDATE_BASELINE=1; nunca solo", () => {
    assert.equal(updateRequested({}), false);
    assert.equal(updateRequested({ npm_lifecycle_event: "visual" }), false);
    assert.equal(updateRequested({ npm_lifecycle_event: "visual:update" }), true);
    assert.equal(updateRequested({ E2E_UPDATE_BASELINE: "1" }), true);
  });
  it("E2E_VISUAL_ONLY limita las capturas por nombre (regenerar solo lo pedido)", () => {
    assert.equal(selected("ajustes-claro-1200x780", {}), true);
    assert.equal(selected("ajustes-claro-1200x780", { E2E_VISUAL_ONLY: "^ajustes-" }), true);
    assert.equal(selected("ayuda-claro-1200x780", { E2E_VISUAL_ONLY: "^ajustes-" }), false);
  });
});
