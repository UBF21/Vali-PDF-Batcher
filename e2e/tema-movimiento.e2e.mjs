// Lote E: modo claro/oscuro (spec §5.20, §10.1) y «reducir movimiento» (spec §11.4) en la ventana real. La emulación de
// `prefers-color-scheme` y `prefers-reduced-motion` va por el protocolo del navegador; el selector de tema es el botón de la barra lateral.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drop, joinButton, page, resetApp, shot, sleep, useApp, waitFor, copyReal, corpusPdfs } from "./harness.mjs";
import { lowContrast as scan } from "./contraste.mjs";
import { go, seed, seedEntry } from "./historial-helpers.mjs";
import { names, radio } from "./miniaturas-comun.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
const appearance = () => page.getByRole("button", { name: "Apariencia" });
/** Elige un tema en el menú «Apariencia» del pie del menú lateral. */
const chooseTheme = async (label) => {
  await appearance().click();
  await page.getByRole("menuitemradio", { name: new RegExp(label) }).click();
};
const savedTheme = () => page.evaluate(() => localStorage.getItem("theme"));
const lowContrast = () => scan(page);
const bodyLuminance = () =>
  page.evaluate(() => {
    const c = document.createElement("canvas").getContext("2d");
    c.fillStyle = getComputedStyle(document.body).backgroundColor;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  });

describe("modo oscuro", { skip }, () => {
  it("con el sistema en oscuro la interfaz se oscurece y cada vista principal se ve bien (unión, miniaturas, ayuda, perfiles, historial)", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await resetApp();
    await waitFor(isDark, "la clase dark al emular el sistema oscuro");
    assert.ok((await bodyLuminance()) < 0.25, "el lienzo es oscuro");
    const files = copyReal(3);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await joinButton().waitFor();
    await shot("170-oscuro-union-lista");
    assert.ok((await scan(page, 21)).length > 20, "control: el detector de contraste sí encuentra textos (con un umbral imposible los marca todos)");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA (4,5:1) en la unión, modo oscuro");
    await radio("Miniaturas").click();
    await page.getByTestId("lot-grid").waitFor();
    await shot("171-oscuro-miniaturas");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA en miniaturas, modo oscuro");
    await page.keyboard.press("Control+2");
    await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
    await shot("172-oscuro-ayuda");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA en la ayuda, modo oscuro");
    await go(3, "Perfiles");
    await shot("173-oscuro-perfiles");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA en perfiles, modo oscuro");
    await seed([seedEntry(1), seedEntry(2, { outcome: "cancelled" })]);
    assert.ok(await isDark(), "sigue oscuro tras recargar");
    await go(4, "Historial");
    await page.getByRole("list", { name: "Ejecuciones" }).getByRole("listitem").first().waitFor();
    await shot("174-oscuro-historial");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA en el historial, modo oscuro");
  });

  it("la unión en curso y el resultado también se ven bien en oscuro", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await resetApp();
    const files = copyReal(3);
    await drop(files);
    await joinButton().waitFor();
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 3 ·/).waitFor();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    await shot("175-oscuro-resultado");
    assert.deepEqual(await lowContrast(), [], "texto con contraste AA en el resultado, modo oscuro");
  });

  it("el menú Apariencia elige Automático, Claro u Oscuro, lo guarda y manda sobre el sistema", async () => {
    await page.emulateMedia({ colorScheme: "light" });
    await resetApp();
    assert.equal(await isDark(), false);
    await chooseTheme("Oscuro");
    await waitFor(isDark, "oscuro forzado aunque el sistema sea claro");
    await waitFor(async () => (await savedTheme()) === "dark", "tema guardado (next-themes)");
    await shot("176-tema-oscuro-forzado");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.ok(await isDark(), "el tema elegido sobrevive a recargar");
    // Automático con el sistema en oscuro sigue al sistema; Claro lo ignora.
    await page.emulateMedia({ colorScheme: "dark" });
    await chooseTheme("Automático");
    await waitFor(isDark, "«Automático» con el sistema en oscuro");
    await chooseTheme("Claro");
    await waitFor(async () => !(await isDark()), "claro forzado aunque el sistema sea oscuro");
    assert.ok((await bodyLuminance()) > 0.6, "el lienzo es claro");
    await shot("177-tema-claro-forzado");
    await page.emulateMedia({ colorScheme: null });
  });

  it("el menú Apariencia se maneja con el teclado", async () => {
    await page.emulateMedia({ colorScheme: "light" });
    await resetApp();
    await appearance().focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitemradio", { name: /Oscuro/ }).waitFor();
    const focused = (label) => waitFor(() => page.evaluate((l) => document.activeElement?.getAttribute("role") === "menuitemradio" && document.activeElement.textContent.startsWith(l), label), `foco en «${label}»`);
    await focused("Automático");
    await page.keyboard.press("ArrowDown");
    await focused("Claro");
    await page.keyboard.press("ArrowDown");
    await focused("Oscuro");
    await page.keyboard.press("Enter");
    await waitFor(isDark, "el tema oscuro elegido con flechas e Intro");
    await page.emulateMedia({ colorScheme: null });
  });
});

describe("reducir movimiento", { skip }, () => {
  /** Animaciones en marcha cuya duración real supera 1 ms (con «reducir movimiento» la hoja de estilos las deja en 0,01 ms). */
  const longAnimations = () =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" && Number(a.effect?.getComputedTiming().duration) > 1)
        .map((a) => a.animationName ?? a.transitionProperty ?? "?"),
    );

  it("control: sin la preferencia, al cambiar de sección sí hay animaciones; con ella, ninguna dura más de 1 ms", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await resetApp();
    await page.keyboard.press("Control+2");
    const animated = await longAnimations();
    assert.ok(animated.length > 0, "el detector ve las animaciones normales de la interfaz");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetApp();
    await page.keyboard.press("Control+2");
    await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
    assert.deepEqual(await longAnimations(), [], "con «reducir movimiento» ninguna animación dura más de 1 ms");
    await shot("178-movimiento-reducido-ayuda");
    await page.emulateMedia({ reducedMotion: null });
  });

  it("con la preferencia, la unión en curso no anima nada y el significado sigue en texto (fase, porcentaje, lotes)", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetApp();
    const files = copyReal(4);
    await drop(files);
    await joinButton().waitFor();
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 4 ·/).waitFor();
    await page.getByRole("button", { name: /^Unir/ }).click();
    await page.getByText(/Uniendo los lotes/).waitFor();
    // El panel anuncia el estado con texto accesible, no solo con movimiento (§11.4).
    const live = page.locator("#run-lot-line");
    assert.equal(await live.getAttribute("aria-live"), "polite");
    assert.equal(await live.getAttribute("role"), "status");
    assert.match(await live.innerText(), /Lote \d+ de 4|Preparando/);
    assert.ok((await page.getByRole("progressbar").getAttribute("aria-valuenow")) !== null);
    assert.deepEqual(await longAnimations(), [], "sin animaciones largas durante la unión");
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    await sleep(50);
    assert.deepEqual(await longAnimations(), [], "ni en el resultado");
    await shot("179-movimiento-reducido-resultado");
    await page.emulateMedia({ reducedMotion: null });
  });
});
