// Bandeja del sistema (opcional): ajuste «Mantener en la bandeja al cerrar» en la ventana REAL y lo que el lado Rust expone
// (`tray_status`: ajuste conocido, icono creado, ventana visible, idioma y textos aplicados). La X se pide con el comando real de la
// ventana (`plugin:window|close`), que dispara el mismo evento que la X de la barra; el menú del icono se ejecuta con `tray_activate`,
// que llama a la MISMA función que el menú del sistema.
// LO QUE NO SE AUTOMATIZA: el clic real sobre el icono de la bandeja de Windows y su menú contextual (ver docs/verificacion-manual-m1.md).
// Este archivo termina cerrando la aplicación de verdad (X con el ajuste apagado), así que esa prueba va la última.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, choose, drop, joinButton, listDir, page, rawInvoke, resetApp, shot, useApp, waitFor, writeStore, DEST } from "./harness.mjs";
import { corpus, lotFiles } from "./lote-b.mjs";
import { manyReal } from "./miniaturas-comun.mjs";

useApp();

const CDP = `http://127.0.0.1:${process.env.E2E_CDP_PORT ?? 9334}/json/version`;
const appAlive = () => fetch(CDP, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const traySwitch = () => page.getByRole("switch", { name: /Mantener en la bandeja al cerrar|Keep in the tray when closing/ });
const status = async () => {
  const r = await rawInvoke("tray_status", {});
  assert.ok("ok" in r, `tray_status falló: ${r.error}`);
  return r.ok;
};
const requestClose = () => rawInvoke("plugin:window|close", { label: "main" });
const activate = (action) => rawInvoke("tray_activate", { action });
const dialog = () => page.getByRole("alertdialog", { name: "¿Cerrar durante la unión?" });
const openSettings = async () => {
  await page.keyboard.press("Control+5");
  await page.getByRole("heading", { level: 1, name: "Ajustes" }).waitFor();
};

describe("bandeja del sistema", () => {
  it("el ajuste existe en Ajustes, viene apagado y Rust no crea ningún icono", async () => {
    await resetApp();
    await openSettings();
    await page.getByRole("heading", { level: 2, name: "Bandeja del sistema" }).waitFor();
    const sw = traySwitch();
    await sw.waitFor();
    assert.equal(await sw.getAttribute("aria-checked"), "false");
    assert.match((await page.getByText(/la X cierra la app/).first().textContent()) ?? "", /Apagado/);
    await waitFor(async () => (await status()).keep === false, "Rust conoce el ajuste apagado");
    const st = await status();
    assert.deepEqual({ keep: st.keep, active: st.active, visible: st.visible }, { keep: false, active: false, visible: true });
    await shot("230-ajustes-bandeja");
  });

  it("encenderlo se guarda en el store de ajustes y Rust crea el icono; apagarlo lo quita", async () => {
    await resetApp();
    await openSettings();
    await traySwitch().click();
    assert.equal(await traySwitch().getAttribute("aria-checked"), "true");
    await waitFor(() => settingsFile().keepInTray === true, "keepInTray=true en settings.json");
    await waitFor(async () => (await status()).active === true, "el icono se crea");
    assert.equal((await status()).keep, true);
    await traySwitch().click();
    await waitFor(() => settingsFile().keepInTray === false, "keepInTray=false en settings.json");
    await waitFor(async () => (await status()).active === false, "el icono se quita");
  });

  it("al arrancar con el ajuste guardado encendido, la interfaz lo muestra y Rust crea el icono", async () => {
    await resetApp({ keepInTray: true });
    await waitFor(async () => (await status()).active === true, "el icono se crea al cargar los ajustes");
    await openSettings();
    assert.equal(await traySwitch().getAttribute("aria-checked"), "true");
    // Un valor guardado que no es booleano no cuenta como encendido.
    await resetApp({ keepInTray: "si" });
    await openSettings();
    assert.equal(await traySwitch().getAttribute("aria-checked"), "false");
    await waitFor(async () => (await status()).active === false, "sin icono con un valor inválido");
  });

  it("con el ajuste encendido la X oculta la ventana (la app sigue viva) y «Abrir» la restaura", async () => {
    await resetApp({ keepInTray: true });
    await waitFor(async () => (await status()).active === true, "el icono existe");
    assert.equal((await status()).visible, true);
    await requestClose();
    await waitFor(async () => (await status()).visible === false, "la ventana queda oculta");
    assert.ok(await appAlive(), "la aplicación sigue abierta");
    assert.equal(await dialog().count(), 0, "sin unión en curso no se pregunta nada");
    assert.equal((await status()).active, true, "el icono sigue en la bandeja");
    assert.deepEqual(await activate("open"), { ok: null });
    await waitFor(async () => (await status()).visible === true, "«Abrir» muestra la ventana");
  });

  it("una opción desconocida del menú de la bandeja se rechaza y no toca nada", async () => {
    await resetApp({ keepInTray: true });
    const r = await activate("nada");
    assert.match(r.error ?? "", /desconocida/);
    assert.ok(await appAlive());
  });

  it("los textos del menú y el tooltip siguen al idioma de la app y se actualizan al cambiarlo", async () => {
    await resetApp({ keepInTray: true, language: "es" });
    await waitFor(async () => (await status()).active === true, "el icono existe");
    let st = await status();
    assert.equal(st.locale, "es");
    assert.deepEqual(st.labels, { open: "Abrir", exit: "Salir", tooltip: "Vali-PDF-Batcher" });
    await openSettings();
    await choose("Idioma de la aplicación", "English");
    await waitFor(async () => (await status()).locale === "en", "Rust recibe el idioma nuevo");
    st = await status();
    assert.deepEqual(st.labels, { open: "Open", exit: "Quit", tooltip: "Vali-PDF-Batcher" });
    assert.equal(st.active, true, "el icono sigue y solo cambian los textos");
    assert.ok(await traySwitch().isVisible(), "la interfaz también está en inglés");
    writeStore("settings", { ...settingsFile(), language: "es" });
  });

  it("la ayuda tiene el tema «Bandeja del sistema»", async () => {
    await resetApp();
    await page.keyboard.press("Control+2");
    await page.getByRole("button", { name: /Bandeja del sistema/ }).first().click();
    await page.getByText(/Mantener en la bandeja al cerrar/).first().waitFor();
  });

  describe("con una unión en curso", { skip: corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false }, () => {
    it("la X oculta la ventana sin cortar la unión y «Salir» la vuelve a mostrar y pregunta, sin cerrar", async () => {
      const TOTAL = 12;
      const files = manyReal(TOTAL);
      await resetApp({ keepInTray: true });
      await waitFor(async () => (await status()).active === true, "el icono existe");
      await drop(files);
      await page.getByText(path.basename(files.at(-1)), { exact: true }).waitFor({ timeout: 60000 });
      await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
      await page.getByLabel("Máx. páginas por lote").fill("1");
      await page.getByText(new RegExp(`Lote ${TOTAL} ·`)).waitFor();
      await joinButton().click();
      await waitFor(() => lotFiles().length >= 1, "el primer lote sellado", 60000);
      await page.getByRole("button", { name: "Pausar" }).click(); // en pausa la unión sigue «en curso»
      await page.getByText(/En pausa/).waitFor();
      await requestClose();
      await waitFor(async () => (await status()).visible === false, "la ventana queda oculta");
      assert.equal(await dialog().count(), 0, "la X con bandeja no pregunta");
      assert.ok(await appAlive());
      assert.deepEqual(await activate("exit"), { ok: null });
      await waitFor(async () => (await status()).visible === true, "«Salir» muestra la ventana");
      await dialog().waitFor();
      await shot("231-salir-bandeja-union");
      assert.ok(await appAlive(), "no se cerró sin preguntar");
      await page.getByRole("button", { name: "Seguir uniendo" }).click();
      await dialog().waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Reanudar" }).click();
      await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
      assert.equal(lotFiles().length, TOTAL, "se sellaron todos los lotes");
      assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
    });
  });

  it("con el ajuste apagado la X cierra la aplicación como siempre (última prueba)", async () => {
    await resetApp();
    assert.equal((await status()).active, false);
    // Si la ventana se cierra antes de que `evaluate` devuelva la respuesta, Playwright lo avisa con «has been closed»: es el efecto buscado.
    await requestClose().catch((e) => assert.match(String(e?.message ?? e), /has been closed/));
    await waitFor(async () => !(await appAlive()), "la aplicación se cierra", 30000);
  });
});
