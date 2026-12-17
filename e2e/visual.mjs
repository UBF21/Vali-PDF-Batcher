// Comparación visual de capturas contra líneas base aprobadas (spec I §3.11, P11). Módulo sin la app: lo usan
// `visual.e2e.mjs` (pantallas canónicas sobre la ventana real) y sus pruebas puras `visual.check.mjs`.
// Las líneas base viven en docs/design/baselines/ y solo se aprueban a mano (`pnpm visual:update`); nunca se actualizan solas.
import fs from "node:fs";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const ROOT = path.resolve(import.meta.dirname, "..");
export const BASELINES = path.join(ROOT, "docs", "design", "baselines");
export const DIFF_DIR = path.join(ROOT, "src-tauri", "target", "visual-diff");

/**
 * Tolerancia de color por píxel (YIQ, 0..1; la de la spec) y proporción máxima de píxeles distintos. La spec proponía 0,5 % de
 * área; aquí se usa 0,02 % porque el ruido medido entre corridas es CERO (5 corridas × 40 capturas, 0 píxeles) y con 0,5 % pasaban
 * cambios reales: un acento de otro color en Historial (0,16 %) o en Ajustes a 720×560 (0,07 %). Configurables por captura.
 */
export const DEFAULTS = Object.freeze({ threshold: 0.1, maxDiffRatio: 0.0002 });

/** Gris sólido con que se tapan las regiones dinámicas (fechas, duraciones, tamaños, rutas) en ambas imágenes. */
export const MASK_RGBA = Object.freeze([128, 128, 128, 255]);

/** Selector de las regiones dinámicas marcadas en los componentes. */
export const MASK_SELECTOR = "[data-vr-mask]";

/** ¿Se pidió aprobar líneas base? `pnpm visual:update` (nombre del script) o `E2E_UPDATE_BASELINE=1`. */
export function updateRequested(env = process.env) {
  return env.E2E_UPDATE_BASELINE === "1" || env.npm_lifecycle_event === "visual:update";
}

/** ¿Esta captura entra en la corrida? `E2E_VISUAL_ONLY` es una expresión regular sobre el nombre (para regenerar solo lo pedido). */
export function selected(name, env = process.env) {
  const only = env.E2E_VISUAL_ONLY;
  return !only || new RegExp(only).test(name);
}

/** Recorta un rectángulo (px de CSS con DPR 1, decimales incluidos) a los límites de la imagen; `null` si queda vacío. */
export function clampRect(rect, width, height) {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Pinta de gris sólido las regiones indicadas (en el sitio): lo que cambia entre corridas no cuenta como diferencia. */
export function paintMasks(png, rects) {
  for (const r of rects) {
    const c = clampRect(r, png.width, png.height);
    if (!c) continue;
    for (let y = c.y0; y < c.y1; y++) fillRow(png, y, c.x0, c.x1);
  }
  return png;
}

function fillRow(png, y, x0, x1) {
  for (let x = x0; x < x1; x++) png.data.set(MASK_RGBA, (y * png.width + x) * 4);
}

/**
 * Compara dos PNG ya enmascarados. Devuelve `{ ok, diffPixels, diffRatio, diff }`; con tamaños distintos, `sizeMismatch` y
 * `diffRatio = 1` (no se compara: una ventana de otro tamaño es siempre un fallo, nunca un «casi igual»).
 */
export function compareImages(actual, baseline, opts = {}) {
  const { threshold, maxDiffRatio } = { ...DEFAULTS, ...opts };
  const { width, height } = actual;
  if (width !== baseline.width || height !== baseline.height) {
    return { ok: false, sizeMismatch: true, diffPixels: width * height, diffRatio: 1, diff: null };
  }
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(actual.data, baseline.data, diff.data, width, height, { threshold });
  const diffRatio = diffPixels / (width * height);
  return { ok: diffRatio <= maxDiffRatio, sizeMismatch: false, diffPixels, diffRatio, diff };
}

/** Pone imágenes una al lado de otra (actual | base | diferencias) para revisarlas de un vistazo. */
export function sideBySide(images) {
  const list = images.filter(Boolean);
  const width = list.reduce((w, p) => w + p.width, 0);
  const height = Math.max(...list.map((p) => p.height));
  const out = new PNG({ width, height, fill: true });
  out.data.fill(255);
  let left = 0;
  for (const p of list) {
    PNG.bitblt(p, out, 0, 0, p.width, p.height, left, 0);
    left += p.width;
  }
  return out;
}

const readPng = (file) => PNG.sync.read(fs.readFileSync(file));
const writePng = (file, png) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, PNG.sync.write(png));
};

/**
 * Decide sobre una captura ya tomada: con `update` escribe la línea base; sin ella compara y, si falla, deja en `diffDir`
 * `<nombre>.diff.png` (actual | base | diferencias) y `<nombre>.actual.png`. Sin línea base y sin `update`, falla con el motivo.
 */
export function checkCapture(name, buffer, { masks = [], update = false, baselines = BASELINES, diffDir = DIFF_DIR, ...opts } = {}) {
  const actual = paintMasks(PNG.sync.read(buffer), masks);
  const baseFile = path.join(baselines, `${name}.png`);
  if (update) {
    writePng(baseFile, actual);
    return { ok: true, updated: true, diffPixels: 0, diffRatio: 0 };
  }
  if (!fs.existsSync(baseFile)) return { ok: false, missing: true, diffPixels: 0, diffRatio: 1, reason: `falta la línea base ${baseFile} (apruébala con pnpm visual:update)` };
  const baseline = paintMasks(readPng(baseFile), masks);
  const res = compareImages(actual, baseline, opts);
  // Lo de una corrida anterior no se confunde con esta: solo quedan los archivos de lo que falla ahora.
  for (const kind of ["diff", "actual"]) fs.rmSync(path.join(diffDir, `${name}.${kind}.png`), { force: true });
  if (!res.ok) writeDiff(name, actual, baseline, res.diff, diffDir);
  return { ok: res.ok, sizeMismatch: res.sizeMismatch, diffPixels: res.diffPixels, diffRatio: res.diffRatio, reason: describe(name, res, diffDir) };
}

function writeDiff(name, actual, baseline, diff, diffDir) {
  writePng(path.join(diffDir, `${name}.diff.png`), sideBySide([actual, baseline, diff]));
  writePng(path.join(diffDir, `${name}.actual.png`), actual);
}

function describe(name, res, diffDir) {
  if (res.ok) return "";
  const where = path.join(diffDir, `${name}.diff.png`);
  if (res.sizeMismatch) return `${name}: la captura no tiene el tamaño de la línea base (ver ${where})`;
  return `${name}: ${(res.diffRatio * 100).toFixed(3)} % de píxeles distintos (${res.diffPixels}); ver ${where}`;
}

/** Rectángulos (px de CSS) de los elementos visibles que casan con los selectores: las regiones dinámicas de la pantalla. */
export async function maskRects(page, selectors = []) {
  return page.evaluate((sels) => {
    const out = [];
    for (const el of document.querySelectorAll(sels.join(","))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    }
    return out;
  }, [MASK_SELECTOR, ...selectors]);
}

/**
 * Toma la captura de la ventana y la compara con su línea base. `opts.mask`: selectores extra a tapar; `threshold` y
 * `maxDiffRatio`, por captura; `opts.capture`: cómo capturar (por defecto `page.screenshot`; el e2e captura por su propia sesión
 * CDP porque `page.screenshot` deshace la emulación de escala). Devuelve el resultado de `checkCapture`.
 */
export async function compareShot(page, name, opts = {}) {
  const { mask = [], update = updateRequested(), capture = () => page.screenshot({ animations: "disabled", caret: "hide" }), ...rest } = opts;
  const masks = await maskRects(page, mask);
  return checkCapture(name, await capture(), { masks, update, ...rest });
}
