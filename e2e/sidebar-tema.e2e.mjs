// Menú lateral y menú «Apariencia» en la ventana real: expandido, plegado y angosto (Sheet); primer pintado sin franja ni
// animación; tema oscuro que persiste y se aplica antes de pintar; «Automático» que sigue a prefers-color-scheme.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { page, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(async () => {
  await restoreViewport();
  await page.evaluate(() => {
    localStorage.removeItem("e2e.trace");
    localStorage.removeItem("theme");
    localStorage.removeItem("vali.sidebar");
  });
});

// Traza del arranque: desde el primer fotograma anota, hasta 30 fotogramas después de que aparezca el menú (tope de seguridad de 30 s, solo para no colgarse si nunca aparece), el ancho de la barra, su estado de asentado y la clase de <html>.
let traceInstalled = false;
async function installTrace() {
  if (traceInstalled) return;
  traceInstalled = true;
  await page.addInitScript(() => {
    if (localStorage.getItem("e2e.trace") !== "1") return;
    const frames = [];
    window.__trace = frames;
    const t0 = performance.now();
    const tick = () => {
      const c = document.querySelector("[data-slot=sidebar-container]");
      const w = document.querySelector("[data-slot=sidebar-wrapper]");
      const r = c?.getBoundingClientRect();
      const gap = document.querySelector("[data-slot=sidebar-gap]")?.getBoundingClientRect();
      frames.push({
        t: Math.round(performance.now() - t0),
        has: !!c,
        width: r ? Math.round(r.width) : null,
        left: r ? Math.round(r.left) : null,
        gap: gap ? Math.round(gap.width) : null,
        settled: w?.hasAttribute("data-settled") ?? false,
        cls: document.documentElement.className,
        bg: getComputedStyle(document.body).backgroundColor,
      });
      // El arranque en frío sirve los módulos de Vite y su duración varía con el estado de la máquina: lo que se mide es el aspecto
      // del menú desde que aparece, no cuánto tarda la aplicación en llegar a pintarlo.
      if (c && !window.__seen) window.__seen = frames.length;
      if (performance.now() - t0 >= 30000 || (window.__seen && frames.length - window.__seen >= 30)) window.__traceDone = true;
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function coldStart(storage) {
  await installTrace();
  await page.evaluate((s) => {
    localStorage.setItem("e2e.trace", "1");
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, storage);
  await page.reload();
  await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
  await waitFor(() => page.evaluate(() => window.__traceDone === true), "fin de la traza de arranque", 45000);
  return page.evaluate(() => window.__trace);
}

const sideWidth = () => page.locator("[data-slot=sidebar-container]").evaluate((el) => Math.round(el.getBoundingClientRect().width));
const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
const storedTheme = () => page.evaluate(() => localStorage.getItem("theme"));
const appearance = () => page.getByRole("button", { name: "Apariencia" });

describe("menú lateral", () => {
  it("expandido muestra logo, grupos y atajos; plegado queda en iconos; Ctrl+B y el botón lo alternan y se recuerda", async () => {
    await viewport(1200, 780);
    await resetApp();
    await page.evaluate(() => localStorage.setItem("vali.sidebar", "1"));
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    const nav = page.getByRole("navigation", { name: "Secciones" });
    await nav.getByText("Trabajo", { exact: true }).waitFor();
    await nav.getByText("Soporte", { exact: true }).waitFor();
    for (const n of ["Lotes", "Perfiles", "Historial", "Ayuda"]) await nav.getByRole("button", { name: new RegExp(`^${n}`) }).waitFor();
    await page.getByText("Vali-PDF-Batcher", { exact: true }).first().waitFor();
    assert.ok((await sideWidth()) >= 200, "expandido: ancho de 16rem");
    await shot("240-sidebar-expandido");

    await page.keyboard.press("Control+b");
    await waitFor(async () => (await sideWidth()) < 80, "el menú se pliega a iconos");
    assert.equal(await page.evaluate(() => localStorage.getItem("vali.sidebar")), "0");
    // El texto de grupo se desvanece con la transición del menú: se espera a que termine.
    await waitFor(async () => (await nav.getByText("Trabajo", { exact: true }).evaluate((el) => Number(getComputedStyle(el).opacity))) === 0, "plegado: el texto de grupo deja de verse");
    await shot("241-sidebar-plegado");

    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.ok((await sideWidth()) < 80, "tras recargar sigue plegado");

    await page.getByRole("button", { name: "Plegar o expandir el menú" }).click();
    await waitFor(async () => (await sideWidth()) >= 200, "el botón lo expande");
    assert.equal(await page.evaluate(() => localStorage.getItem("vali.sidebar")), "1");

    for (const [keys, heading] of [["Control+3", /perfiles/i], ["Control+4", /historial/i], ["Control+2", /ayuda/i], ["Control+1", /nuevo lote/i]]) {
      await page.keyboard.press(keys);
      await page.getByRole("heading", { name: heading }).first().waitFor();
    }
  });

  it("angosto (<900 px) el menú es un panel que se abre con el botón y se cierra al elegir", async () => {
    await viewport(720, 560);
    await resetApp();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal(await page.locator("[data-slot=sidebar-container]").count(), 0, "sin barra fija");
    await page.getByRole("button", { name: "Plegar o expandir el menú" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor();
    await shot("242-sidebar-angosto-panel");
    await sheet.getByRole("button", { name: /^Historial/ }).click();
    await sheet.waitFor({ state: "detached" });
    await page.getByRole("heading", { name: /historial/i }).first().waitFor();
    await shot("243-sidebar-angosto-historial");
  });

  it("primer pintado: el menú aparece ya en su sitio, sin franja ni animación (expandido y plegado)", async () => {
    await viewport(1200, 780);
    await resetApp();
    for (const [stored, label] of [["1", "expandido"], ["0", "plegado"]]) {
      const frames = await coldStart({ "vali.sidebar": stored });
      const shown = frames.filter((f) => f.has);
      assert.ok(shown.length > 5, `${label}: el menú aparece`);
      const widths = new Set(shown.map((f) => f.width));
      assert.equal(widths.size, 1, `${label}: ancho constante desde el primer fotograma (${[...widths].join(",")})`);
      assert.equal(new Set(shown.map((f) => f.left)).size, 1, `${label}: sin deslizamiento horizontal`);
      assert.equal(new Set(shown.map((f) => f.gap)).size, 1, `${label}: el hueco del contenido tampoco anima`);
      assert.ok(shown.some((f) => f.settled), `${label}: las transiciones se habilitan después del primer pintado`);
      assert.ok(!shown[0].settled, `${label}: en el primer fotograma aún no están habilitadas`);
    }
  });
});

describe("menú Apariencia", () => {
  it("elegir Oscuro oscurece la interfaz, persiste tras recargar y la clase está puesta desde el primer fotograma", async () => {
    await viewport(1200, 780);
    await resetApp();
    await page.evaluate(() => localStorage.setItem("vali.sidebar", "1"));
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal(await isDark(), false);
    await appearance().click();
    await shot("244-apariencia-menu");
    await page.getByRole("menuitemradio", { name: /Oscuro/ }).click();
    await waitFor(isDark, "clase dark en <html>");
    assert.equal(await storedTheme(), "dark");
    await shot("245-apariencia-oscuro");

    const frames = await coldStart({});
    assert.ok(frames.length > 5);
    assert.ok(frames.every((f) => /\bdark\b/.test(f.cls)), `la clase dark está desde el primer fotograma: ${[...new Set(frames.map((f) => f.cls))].join(" | ")}`);
    const first = frames.find((f) => f.has);
    assert.ok(first, "la interfaz aparece");
    assert.ok(!frames.some((f) => f.bg === "rgb(255, 255, 255)"), "sin destello de fondo blanco en el arranque");
    assert.equal(await isDark(), true, "persiste tras recargar");

    // Volver a Claro desde el menú.
    await appearance().click();
    await page.getByRole("menuitemradio", { name: /Claro/ }).click();
    await waitFor(async () => !(await isDark()), "vuelve a claro");
    assert.equal(await storedTheme(), "light");
  });

  it("Automático sigue la emulación de prefers-color-scheme", async () => {
    await viewport(1200, 780);
    await page.emulateMedia({ colorScheme: "light" });
    await resetApp();
    await appearance().click();
    await page.getByRole("menuitemradio", { name: /Automático/ }).click();
    await waitFor(async () => (await storedTheme()) === "system", "tema automático guardado");
    assert.equal(await isDark(), false);
    await page.emulateMedia({ colorScheme: "dark" });
    await waitFor(isDark, "el sistema pasa a oscuro y la app lo sigue");
    await shot("246-apariencia-automatico-oscuro");
    await page.emulateMedia({ colorScheme: "light" });
    await waitFor(async () => !(await isDark()), "el sistema vuelve a claro y la app lo sigue");
  });

  it("la paleta Ctrl+K ofrece «Tema: Oscuro» y cambia el tema", async () => {
    await viewport(1200, 780);
    await page.emulateMedia({ colorScheme: "light" });
    await resetApp();
    await page.keyboard.press("Control+k");
    await page.getByRole("option", { name: /Tema: Oscuro/ }).click();
    await waitFor(isDark, "la paleta pone el tema oscuro");
    assert.equal(await storedTheme(), "dark");
  });
});
