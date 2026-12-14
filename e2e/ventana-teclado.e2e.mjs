// Lote E: tamaños de ventana (mínimo 720×560 según tauri.conf.json) y teclado (spec §15, §5.20): navegación solo con
// teclado, foco visible y los atajos de la aplicación. La ventana se redimensiona con la emulación de métricas del navegador.
import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { copyReal, corpusPdfs, drop, joinButton, listDir, DEST, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { names, radio } from "./miniaturas-comun.mjs";
import { closeRulesSheet, ensureRulesVisible } from "./ui-helpers.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

// La sesión de protocolo se mantiene abierta mientras dura la emulación: al cerrarla, el navegador la deshace.
let sizing = null;
async function resize(width, height) {
  sizing ??= await page.context().newCDPSession(page);
  await sizing.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
}
const restoreSize = async () => {
  if (!sizing) return;
  await sizing.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  await sizing.detach().catch(() => {});
  sizing = null;
};
afterEach(restoreSize);

async function loadThree(settings = {}) {
  await resetApp(settings);
  const files = copyReal(3);
  await drop(files);
  for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
  await joinButton().waitFor();
  return files;
}

/** Elementos cuyo recuadro se sale por la derecha de la ventana (desbordamiento horizontal real); el carrusel de chips queda recortado a propósito. */
const overflowing = () =>
  page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > limit + 1 && !el.closest("[data-radix-popper-content-wrapper]") && !el.closest("[data-carousel]")) out.push(`${el.tagName.toLowerCase()} ${Math.round(r.right)}>${limit}`);
    }
    return { scroll: document.documentElement.scrollWidth - limit, out: out.slice(0, 5) };
  });

describe("tamaños de ventana", { skip }, () => {
  for (const [w, h, id] of [
    [720, 560, "180-ventana-minima-720x560"],
    [900, 640, "181-ventana-900x640"],
    [1600, 900, "182-ventana-1600x900"],
  ]) {
    it(`${w}×${h}: sin desplazamiento horizontal, «Unir» alcanzable, lista y reglas utilizables`, async () => {
      await resize(w, h);
      const files = await loadThree();
      await shot(id);
      const o = await overflowing();
      assert.ok(o.scroll <= 0, `sin desplazamiento horizontal (${o.scroll}px)`);
      assert.deepEqual(o.out, [], "nada se sale por la derecha");
      const join = joinButton();
      await join.scrollIntoViewIfNeeded();
      const box = await join.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= w && box.height >= 36, `«Unir» entra en la ventana (${JSON.stringify(box)})`);
      for (const n of names(files)) assert.ok(await page.getByText(n, { exact: true }).first().isVisible(), `${n} visible`);
      await ensureRulesVisible();
      await page.getByLabel("Máx. páginas por lote").scrollIntoViewIfNeeded();
      assert.ok(await page.getByLabel("Máx. páginas por lote").isVisible(), "el panel de reglas es alcanzable");
      await closeRulesSheet();
      await radio("Miniaturas").click();
      await page.getByTestId("lot-grid").waitFor();
      assert.ok((await overflowing()).scroll <= 0, "Miniaturas tampoco desborda");
      await shot(`${id}-miniaturas`);
    });
  }

  it("720×560: la unión completa funciona y el resultado se ve entero", async () => {
    await resize(720, 560);
    await loadThree();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    assert.ok((await overflowing()).scroll <= 0, "el resultado no desborda");
    await shot("183-ventana-minima-resultado");
  });

  it("720×560: ayuda, perfiles e historial caben sin desbordar", async () => {
    await resize(720, 560);
    await resetApp();
    for (const [key, title] of [["2", "ayuda"], ["3", "Perfiles"], ["4", "Historial"]]) {
      await page.keyboard.press(`Control+${key}`);
      await page.getByRole("heading", { name: new RegExp(title, "i") }).first().waitFor();
      assert.ok((await overflowing()).scroll <= 0, `${title} no desborda`);
      await shot(`184-ventana-minima-${title.toLowerCase()}`);
    }
  });
});

/** ¿El elemento enfocado muestra un indicador de foco visible (anillo, contorno o sombra propia o de su contenedor)? */
const focusIndicator = () =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { name: "(nada)", ok: true };
    const name = el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 30) || el.tagName;
    const styled = (n) => {
      const cs = getComputedStyle(n);
      const ring = cs.boxShadow !== "none" && /\d/.test(cs.boxShadow);
      const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
      return ring || outline;
    };
    return { name: `${el.tagName.toLowerCase()} «${name}»`, ok: styled(el) || (el.parentElement ? styled(el.parentElement) : false) };
  });

describe("teclado y foco visible", { skip }, () => {
  it("recorrer la pantalla con Tab: todo lo que recibe el foco lo muestra, y se llega a «Unir»", async () => {
    await loadThree();
    await page.evaluate(() => document.activeElement?.blur());
    const seen = [];
    const missing = [];
    for (let i = 0; i < 150; i++) {
      await page.keyboard.press("Tab");
      const f = await focusIndicator();
      seen.push(f.name);
      if (!f.ok) missing.push(f.name);
      if (/Unir/.test(f.name)) break;
    }
    assert.ok(seen.some((s) => /Unir/.test(s)), `se llega a «Unir» solo con Tab (${seen.length} pasos: ${seen.join(" > ")})`);
    assert.deepEqual(missing, [], "todo elemento enfocado muestra el foco");
    await shot("185-foco-visible-en-unir");
  });

  it("Mayús+Tab vuelve atrás y Escape cierra la miniatura ampliada devolviendo el foco", async () => {
    await loadThree();
    await page.getByRole("button", { name: /^Detalles de/ }).first().focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await shot("186-detalle-con-teclado");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.ok(await page.evaluate(() => document.activeElement !== document.body), "el foco no se pierde al cerrar");
    await page.keyboard.press("Shift+Tab");
    assert.ok((await focusIndicator()).ok);
  });

  it("Ctrl+1 a Ctrl+4 cambian de sección y Ctrl+B pliega o expande el menú lateral", async () => {
    await loadThree();
    const sidebarState = () => page.locator("[data-slot=sidebar][data-state]").first().getAttribute("data-state");
    for (const [key, title] of [["2", /ayuda/i], ["3", /Perfiles/], ["4", /Historial/], ["1", /Nuevo lote/]]) {
      await page.keyboard.press(`Control+${key}`);
      await page.getByRole("heading", { level: 1, name: title }).waitFor();
    }
    const before = await sidebarState();
    await page.keyboard.press("Control+b");
    await waitFor(async () => (await sidebarState()) !== before, "Ctrl+B cambia el menú lateral");
    await page.keyboard.press("Control+b");
    await waitFor(async () => (await sidebarState()) === before, "Ctrl+B lo devuelve");
  });

  it("lista: flechas mueven entre filas, Espacio selecciona, Intro abre el detalle y Supr quita (spec §15)", async () => {
    const files = await loadThree();
    const [a, b, c] = names(files);
    const row = (n) => page.locator("li[data-row]", { hasText: n });
    await row(a).focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await row(b).evaluate((el) => el === document.activeElement), true, "↓ pasa a la 2.ª fila");
    await page.keyboard.press("End");
    assert.equal(await row(c).evaluate((el) => el === document.activeElement), true, "Fin va a la última");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Space");
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${b}` }).getAttribute("aria-checked"), "true", "Espacio marca la fila");
    await page.keyboard.press("Space");
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${b}` }).getAttribute("aria-checked"), "false", "otra vez la desmarca");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await row(b).focus();
    await page.keyboard.press("Delete");
    await page.getByText(b, { exact: true }).waitFor({ state: "detached" });
    assert.ok(await page.getByText(a, { exact: true }).first().isVisible(), "las demás se quedan");
  });

  it("miniaturas: las mismas teclas funcionan en las tarjetas", async () => {
    const files = await loadThree({ view: "thumbs" });
    const [a, b] = names(files);
    await page.getByTestId("lot-grid").waitFor();
    const card = (n) => page.locator("li[data-row]", { hasText: n });
    await card(a).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await card(b).evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("Space");
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${b}` }).getAttribute("aria-checked"), "true");
    await page.keyboard.press("Delete");
    await page.getByText(b, { exact: true }).waitFor({ state: "detached" });
  });

  it("Ctrl+K abre la paleta de comandos: filtra, Intro ejecuta y Escape cierra (spec §5.20)", async () => {
    await resetApp();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Paleta de comandos" });
    await palette.waitFor();
    await shot("192-paleta-de-comandos");
    await page.keyboard.type("perfiles");
    await palette.getByRole("option").first().waitFor();
    assert.equal(await palette.getByRole("option").count(), 1, "el filtro deja solo el comando que coincide");
    await page.keyboard.press("Enter");
    await palette.waitFor({ state: "detached" });
    await page.getByRole("heading", { level: 1, name: /Perfiles/ }).waitFor();
    await page.keyboard.press("Control+k");
    await palette.waitFor();
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "detached" });
    // «Tema: …» desde la paleta: se elige con el teclado y next-themes lo guarda.
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Tema: Oscuro");
    await palette.getByRole("option", { name: /Tema: Oscuro/ }).waitFor();
    await page.keyboard.press("Enter");
    await waitFor(() => page.evaluate(() => document.documentElement.classList.contains("dark") && localStorage.getItem("theme") === "dark"), "el tema oscuro desde la paleta");
  });

  it("pegar rutas (Ctrl+V) agrega los archivos; pegar texto cualquiera no hace nada", async () => {
    await resetApp();
    const files = copyReal(2);
    const pasteText = (text) =>
      page.evaluate((t) => {
        const data = new DataTransfer();
        data.setData("text", t);
        document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
    await pasteText("esto no es una ruta");
    await page.waitForTimeout(500);
    assert.equal(await page.getByRole("button", { name: /^Unir/ }).count(), 0, "texto cualquiera: no pasa nada");
    await pasteText(files.map((f) => `"${f}"`).join("\r\n"));
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await shot("187-rutas-pegadas");
  });

  it("solo con teclado se une: se llega a «Unir», Intro, y el lote queda en el destino", async () => {
    await loadThree();
    await joinButton().focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    assert.ok(listDir(DEST).some((f) => f.endsWith(".pdf")));
    await page.getByRole("button", { name: "Nuevo lote" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.ok(path.isAbsolute(DEST));
  });
});
