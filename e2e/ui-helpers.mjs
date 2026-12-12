// Utilidades de los e2e de la interfaz nueva (layout ziper, acordeón de reglas, sidebar, visor): tamaño de ventana por CDP,
// medidas de desplazamiento y lectura de los Select de Radix.
import path from "node:path";
import { copyReal, drop, joinButton, page, waitFor } from "./harness.mjs";
import { manyReal, names } from "./miniaturas-comun.mjs";

let sizing = null;

/** Fuerza el tamaño de la ventana (emulación del navegador; la ventana nativa no cambia). */
export async function viewport(width, height) {
  sizing ??= await page.context().newCDPSession(page);
  await sizing.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
}

/** Devuelve la ventana a su tamaño real y quita emulaciones; llamar en `afterEach`. */
export async function restoreViewport() {
  await page.emulateMedia({ reducedMotion: null, colorScheme: null }).catch(() => {});
  if (!sizing) return;
  await sizing.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  await sizing.detach().catch(() => {});
  sizing = null;
}

/** Medidas de desplazamiento de la página entera. */
export const pageScroll = () =>
  page.evaluate(() => {
    const el = document.scrollingElement;
    return { sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth, bodyOverflow: getComputedStyle(document.body).overflowY };
  });

/** Elementos con desplazamiento vertical real (overflow auto/scroll y contenido que no cabe), descritos para el mensaje de error. */
export const scrollers = () =>
  page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (!/(auto|scroll)/.test(cs.overflowY)) continue;
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      out.push({ id: el.id, slot: el.getAttribute("data-slot") ?? "", tag: el.tagName.toLowerCase(), inRules: !!el.closest("aside[aria-label=Reglas]"), cls: String(el.className).slice(0, 60) });
    }
    return out;
  });

/** Abre el combobox por su nombre accesible y pulsa la opción por su texto exacto. */
export async function pick(comboName, optionName) {
  await page.getByRole("combobox", { name: comboName, exact: true }).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}

/** Valor visible de un combobox de Radix (su texto, no un `value` de input). */
export const comboText = async (comboName) => ((await page.getByRole("combobox", { name: comboName, exact: true }).textContent()) ?? "").trim();

/** Carga `n` facturas reales (copias con nombre propio) y espera a que el botón Unir esté listo. */
export async function loadMany(n) {
  const files = manyReal(n);
  await drop(files);
  await page.getByText(path.basename(files.at(-1)), { exact: true }).waitFor({ timeout: 60000 });
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
  return files;
}

/** Carga las `n` primeras facturas reales y espera a que aparezcan todas. */
export async function loadReal(n = 3) {
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).first().waitFor();
  await joinButton().waitFor();
  return files;
}

/** Cuerpo con desplazamiento del panel de reglas y si se ve barra (ancho de caja distinto del ancho útil). */
export const rulesBar = () =>
  page.evaluate(() => {
    const b = document.getElementById("reglas-cuerpo");
    return { offsetWidth: b.offsetWidth, clientWidth: b.clientWidth, sh: b.scrollHeight, ch: b.clientHeight };
  });

/** En ventana compacta (<1024 px de ancho o <700 de alto) Reglas es un panel lateral cerrado: lo abre. En ancha ya está acoplado. */
export async function ensureRulesVisible() {
  const aside = page.locator("aside[aria-label=Reglas]");
  if ((await aside.count()) === 0) await page.getByRole("button", { name: "Mostrar u ocultar las reglas" }).click();
  await aside.waitFor();
}

/** Cierra el panel lateral de Reglas (ventana compacta) si está abierto, para poder usar el resto de la pantalla. */
export async function closeRulesSheet() {
  const dlg = page.getByRole("dialog", { name: "Reglas de unión" });
  if ((await dlg.count()) > 0) {
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });
  }
}
