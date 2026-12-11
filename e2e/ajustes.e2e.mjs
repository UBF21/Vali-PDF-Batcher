// Lote F: pantalla «Ajustes» (spec §7.1), interruptor «Incluir subcarpetas» (§5.1) y notificación de Windows al terminar (§5.20).
// Facturas reales del corpus copiadas a carpetas propias. La notificación del sistema se sustituye por un registro (no sale nada al
// escritorio) y el foco de la ventana se fuerza: lo que se prueba es la decisión de la app, no el aviso del sistema operativo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, copyReal, corpusPdfs, drop, forceFocus, joinButton, listDir, menuButton, DEST, notifyCalls, page, resetApp, shot, useApp, waitFor, WORK } from "./harness.mjs";
import { names } from "./miniaturas-comun.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const heading = (name) => page.getByRole("heading", { level: 1, name });
const subSwitch = () => page.getByRole("switch", { name: "Incluir subcarpetas" });
const notifySwitch = () => page.getByRole("switch", { name: "Notificar al terminar una unión" });
const checked = async (sw) => (await sw.getAttribute("aria-checked")) === "true";

/** Carpeta real con dos niveles: a.pdf en la raíz, b.pdf en «sub» y c.pdf en «sub/hondo». Devuelve la raíz y los nombres. */
function folderTree() {
  const root = path.join(WORK, `arbol-${Date.now()}`);
  const [a, b, c] = copyReal(3);
  const put = (src, rel) => {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(src, target);
    return path.basename(target);
  };
  return { root, top: put(a, "a_raiz.pdf"), sub: put(b, path.join("sub", "b_sub.pdf")), deep: put(c, path.join("sub", "hondo", "c_hondo.pdf")) };
}

describe("pantalla Ajustes", { skip }, () => {
  it("está en el menú lateral, se abre con Ctrl+5 y agrupa tema, subcarpetas, aviso, historial y bienvenida", async () => {
    await resetApp();
    await menuButton("Ajustes").waitFor();
    await page.keyboard.press("Control+5");
    await heading("Ajustes").waitFor();
    assert.equal(await menuButton("Ajustes").getAttribute("aria-current"), "page");
    for (const g of ["Apariencia", "Al cargar documentos", "Avisos", "Historial", "Ayuda"]) {
      assert.ok(await page.getByRole("heading", { level: 2, name: g }).isVisible(), g);
    }
    for (const name of ["Claro", "Oscuro", "Automático"]) assert.ok(await page.getByRole("radio", { name }).isVisible(), name);
    assert.ok(await page.getByRole("combobox", { name: "Ejecuciones que se conservan" }).isVisible());
    assert.ok(await page.getByRole("button", { name: "Ver la bienvenida" }).isVisible());
    // Las reglas de la unión no se repiten aquí: siguen solo en «Reglas».
    assert.equal(await page.getByLabel("Máx. páginas por lote").count(), 0);
    // Sin scroll global: lo que no cabe se desplaza dentro de la pantalla.
    const scroll = await page.evaluate(() => ({ sh: document.scrollingElement.scrollHeight, ch: document.scrollingElement.clientHeight }));
    assert.ok(scroll.sh <= scroll.ch + 1, `la página no desplaza (${scroll.sh} > ${scroll.ch})`);
    await shot("200-ajustes");
  });

  it("el tema de Ajustes es el mismo que el del menú lateral", async () => {
    await resetApp();
    await page.keyboard.press("Control+5");
    await heading("Ajustes").waitFor();
    await page.getByRole("radio", { name: "Oscuro" }).click();
    await waitFor(() => page.evaluate(() => document.documentElement.classList.contains("dark")), "la interfaz pasa a oscuro");
    await page.getByRole("button", { name: "Apariencia" }).click();
    assert.equal(await page.getByRole("menuitemradio", { name: /Oscuro/ }).getAttribute("aria-checked"), "true");
    await page.keyboard.press("Escape");
    await page.getByRole("radio", { name: "Automático" }).click();
  });

  it("los interruptores se guardan en settings.json, sobreviven a recargar y no son reglas de perfil", async () => {
    await resetApp({ includeSubfolders: true, notifyOnFinish: true });
    await page.keyboard.press("Control+5");
    await heading("Ajustes").waitFor();
    assert.ok(await checked(subSwitch()));
    assert.ok(await checked(notifySwitch()));
    await subSwitch().click();
    await notifySwitch().click();
    await waitFor(() => settingsFile().includeSubfolders === false && settingsFile().notifyOnFinish === false, "los dos ajustes guardados en disco");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await page.keyboard.press("Control+5");
    await heading("Ajustes").waitFor();
    assert.equal(await checked(subSwitch()), false);
    assert.equal(await checked(notifySwitch()), false);
    await shot("201-ajustes-apagados");
    // El perfil activo no cambia por tocar estos ajustes (no son reglas): «Lotes» no muestra «modificado».
    await page.keyboard.press("Control+1");
    assert.equal(await page.getByText("modificado", { exact: true }).count(), 0);
  });

  it("el límite del historial se cambia aquí y es el mismo que en Historial", async () => {
    await resetApp();
    await page.keyboard.press("Control+5");
    await heading("Ajustes").waitFor();
    await page.getByRole("combobox", { name: "Ejecuciones que se conservan" }).click();
    await page.getByRole("option", { name: "50", exact: true }).click();
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(APPDATA, "history.json"), "utf8")).limit === 50, "el límite guardado en el historial");
    await page.keyboard.press("Control+4");
    await heading("Historial").waitFor();
    assert.match((await page.getByRole("combobox", { name: "Ejecuciones que se conservan" }).textContent()) ?? "", /50/);
  });

  it("«Ver la bienvenida» abre la bienvenida", async () => {
    await resetApp();
    await page.keyboard.press("Control+5");
    await page.getByRole("button", { name: "Ver la bienvenida" }).click();
    await page.getByRole("dialog").waitFor();
  });
});

describe("incluir subcarpetas (spec §5.1)", { skip }, () => {
  it("encendido (lo habitual) una carpeta trae sus PDFs de todos los niveles", async () => {
    await resetApp();
    const t = folderTree();
    await drop([t.root]);
    for (const n of [t.top, t.sub, t.deep]) await page.getByText(n, { exact: true }).waitFor();
    assert.equal(await page.locator("[data-row]").count(), 3);
  });

  it("apagado desde Ajustes una carpeta trae solo los PDFs de su nivel; un archivo suelto de una subcarpeta sí se acepta", async () => {
    await resetApp();
    await page.keyboard.press("Control+5");
    await subSwitch().click();
    await waitFor(() => settingsFile().includeSubfolders === false, "el ajuste guardado");
    await page.keyboard.press("Control+1");
    const t = folderTree();
    await drop([t.root]);
    await page.getByText(t.top, { exact: true }).waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    assert.equal(await page.locator("[data-row]").count(), 1, "solo a_raiz.pdf");
    assert.equal(await page.getByText(t.sub, { exact: true }).count(), 0);
    assert.equal(await page.getByText(t.deep, { exact: true }).count(), 0);
    // Un archivo elegido a mano no es una carpeta: entra aunque esté en una subcarpeta.
    await drop([path.join(t.root, "sub", t.sub)]);
    await page.getByText(t.sub, { exact: true }).waitFor();
    assert.equal(await page.locator("[data-row]").count(), 2);
    await shot("202-sin-subcarpetas");
  });

  it("al volver a encenderlo, la misma carpeta trae todo", async () => {
    await resetApp({ includeSubfolders: false });
    await page.keyboard.press("Control+5");
    await subSwitch().click();
    await waitFor(() => settingsFile().includeSubfolders === true, "el ajuste guardado");
    await page.keyboard.press("Control+1");
    const t = folderTree();
    await drop([t.root]);
    for (const n of [t.top, t.sub, t.deep]) await page.getByText(n, { exact: true }).waitFor();
  });
});

describe("notificación de Windows al terminar (spec §5.20)", { skip }, () => {
  async function runTwo() {
    const files = copyReal(2);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
  }

  it("con la ventana sin foco y el ajuste activo envía una notificación con el resultado", async () => {
    await resetApp({ notifyOnFinish: true });
    await forceFocus(false);
    await runTwo();
    await waitFor(async () => (await notifyCalls()).length === 1, "una notificación enviada");
    const [n] = await notifyCalls();
    assert.equal(n.title, "Unión terminada");
    assert.match(n.body, /^1 lote unido\.$/);
    assert.equal(listDir(DEST).filter((f) => f.endsWith(".pdf")).length, 1, "la unión sí se hizo");
  });

  it("con la ventana en primer plano no notifica (ya se ve el resultado)", async () => {
    await resetApp({ notifyOnFinish: true });
    await forceFocus(true);
    await runTwo();
    await new Promise((r) => setTimeout(r, 1200));
    assert.deepEqual(await notifyCalls(), []);
  });

  it("con el ajuste desactivado en Ajustes no notifica aunque la ventana no tenga el foco", async () => {
    await resetApp({ notifyOnFinish: true });
    await page.keyboard.press("Control+5");
    await notifySwitch().click();
    await waitFor(() => settingsFile().notifyOnFinish === false, "el ajuste guardado");
    await page.keyboard.press("Control+1");
    await forceFocus(false);
    await runTwo();
    await new Promise((r) => setTimeout(r, 1200));
    assert.deepEqual(await notifyCalls(), []);
  });
});
