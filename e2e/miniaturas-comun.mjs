// Utilidades compartidas por los e2e de miniaturas (Lote C): casos reales con el corpus de facturas.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APPDATA, copyReal, corpusPdfs, drop, listDir, page, rawInvoke, resetApp, WORK } from "./harness.mjs";

export const corpus = corpusPdfs();
export const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

export const THUMBS = path.join(APPDATA, "thumbs");
export const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
export const names = (files) => files.map((f) => path.basename(f));
export const radio = (name) => page.getByRole("radio", { name, exact: true });
export const grid = () => page.getByTestId("lot-grid");
export const thumbSel = (name, state) => `[data-testid="thumb-${name}"]${state ? `[data-state="${state}"]` : ""}`;
/** Espera el estado de una miniatura; la carga es diferida, así que primero la trae a la vista. */
export const waitThumb = (name, state = "ready") =>
  page
    .locator(thumbSel(name))
    .first()
    .scrollIntoViewIfNeeded({ timeout: 30000 })
    .then(() => page.locator(thumbSel(name, state)).first().waitFor({ timeout: 30000 }))
    .catch(async (e) => {
      const seen = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid^="thumb-"]')).map((el) => `${el.dataset.testid}=${el.dataset.state}`));
      throw new Error(`${e.message.slice(0, 120)} · estados vistos: ${seen.join(", ")}`);
    });
export const stateOf = (name) => page.locator(thumbSel(name)).first().getAttribute("data-state");
export const field = (name) => page.getByRole("textbox", { name: `Contraseña de ${name}` });
export const stats = async () => (await rawInvoke("thumb_stats")).ok;
export const cacheFiles = () => listDir(THUMBS).filter((f) => f.endsWith(".png"));

/** Datos reales de la <img> de una miniatura: tamaño natural, huella del archivo y cuántos píxeles no son blancos. */
export const imageInfo = (name, scope = "") =>
  page.evaluate(async ([n, scope]) => {
    const img = document.querySelector(`${scope} [data-testid="thumb-${n}"] img`);
    if (!img) return null;
    await img.decode().catch(() => {});
    const bytes = await (await fetch(img.src)).arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map((b) => b.toString(16).padStart(2, "0")).join("");
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) ink++;
    return { w: img.naturalWidth, h: img.naturalHeight, digest, ink, alt: img.alt };
  }, [name, scope]);

export async function loadReal(n, view = "list") {
  await resetApp({ view });
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).waitFor();
  await page.getByRole("button", { name: /^Unir/ }).waitFor();
  return files;
}

/** `n` documentos reales (con repeticiones de las 11 facturas) con nombres únicos, para listas largas. */
export function manyReal(n) {
  const dir = path.join(WORK, `muchas-${n}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const src = corpus[i % corpus.length];
    const target = path.join(dir, `${String(i + 1).padStart(3, "0")}_${path.basename(src)}`);
    fs.copyFileSync(src, target);
    return target;
  });
}

