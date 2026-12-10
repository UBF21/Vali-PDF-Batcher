// Lote A, parte 2 (spec §5.1 «Acciones sobre la lista»): selección múltiple, quitar seleccionados, quitar todo,
// Supr y «Abrir ubicación»; además, que el aviso de «Probar con un ejemplo» no tape el encabezado.
// Facturas reales del corpus (copiadas). «Abrir ubicación» se intercepta en la ventana para no abrir el Explorador.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { copyReal, corpusPdfs, drop, interceptCommands, page, rawInvoke, resetApp, shot, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

const corpus = corpusPdfs();
const skip = corpus.length < 5 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const check = (name) => page.getByRole("checkbox", { name: `Seleccionar ${name}` });
const names = (files) => files.map((f) => path.basename(f));

async function load(n = 5) {
  await resetApp();
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).waitFor();
  await page.getByRole("button", { name: /^Unir/ }).waitFor();
  return files;
}

describe("acciones sobre la lista (spec §5.1)", { skip }, () => {
  it("selección múltiple por casilla: la barra cuenta, «Quitar seleccionados» quita solo esas filas y los archivos siguen en disco", async () => {
    const files = await load();
    const hashes = files.map(sha);
    const [a, b, c, d] = names(files);
    assert.equal(await page.getByText(/seleccionado/).count(), 0, "sin selección no hay contador");
    await check(a).check();
    await page.getByText("1 seleccionado", { exact: true }).waitFor();
    await check(c).check();
    await page.getByText("2 seleccionados", { exact: true }).waitFor();
    await shot("76-seleccion-multiple");
    await page.getByRole("button", { name: "Quitar seleccionados" }).click();
    await page.getByText(a, { exact: true }).waitFor({ state: "detached" });
    await page.getByText(c, { exact: true }).waitFor({ state: "detached" });
    await page.getByText(b, { exact: true }).waitFor();
    await page.getByText(d, { exact: true }).waitFor();
    assert.equal(await page.getByText(/seleccionado/).count(), 0, "la selección se vacía");
    assert.equal(await page.getByRole("button", { name: "Quitar seleccionados" }).count(), 0);
    // El plan se recalcula: ahora son 3 facturas, no 5.
    await page.getByText(/1 lote · [0-9]+ págs/).first().waitFor();
    files.forEach((f, i) => assert.equal(sha(f), hashes[i], "el original no cambia al quitarlo de la lista"));
    await shot("77-tras-quitar-seleccionados");
  });

  it("«Seleccionar todo» marca todas las filas, incluidas las pendientes, y vuelve a la zona de soltar al quitarlas", async () => {
    await resetApp();
    const dir = path.join(WORK, "lista-pend");
    fs.mkdirSync(dir, { recursive: true });
    const ok = path.join(dir, "ok_factura.pdf");
    const broken = path.join(dir, "cortada_factura.pdf");
    fs.copyFileSync(corpus[0], ok);
    fs.copyFileSync(corpus[1], broken);
    fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
    await drop([ok, broken]);
    await page.getByText("cortada_factura.pdf").waitFor();
    await page.getByRole("checkbox", { name: "Seleccionar todo" }).check();
    await page.getByText("2 seleccionados", { exact: true }).waitFor();
    assert.ok(await check("cortada_factura.pdf").isChecked(), "la fila pendiente también se marca");
    await page.getByRole("button", { name: "Quitar seleccionados" }).click();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
  });

  it("«Quitar todo» vacía la lista", async () => {
    await load(3);
    await page.getByRole("button", { name: "Quitar todo" }).click();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
  });

  it("Supr con la fila enfocada la quita", async () => {
    const files = await load(3);
    const [a, b] = names(files);
    const row = page.locator("ul[aria-label='Documentos por lote'] > li", { has: page.getByText(b, { exact: true }) });
    await row.focus();
    await page.keyboard.press("Delete");
    await page.getByText(b, { exact: true }).waitFor({ state: "detached" });
    await page.getByText(a, { exact: true }).waitFor();
  });

  it("«Abrir ubicación» por fila llama a reveal_path con la ruta de ese archivo (sin abrir el Explorador)", async () => {
    const files = await load(3);
    const target = files[1];
    // Red de seguridad: sin el archivo, aunque la intercepción fallara el backend real rechazaría la ruta y nunca abriría el Explorador.
    fs.rmSync(target);
    const spy = await interceptCommands(["reveal_path"]);
    await page.getByRole("button", { name: `Abrir ubicación de ${path.basename(target)}` }).click();
    await waitFor(async () => (await spy.calls()).length > 0, "la llamada a reveal_path").catch(async (e) => {
      throw new Error(`${e.message}; avisos en pantalla: ${JSON.stringify(await page.getByRole("alert").allInnerTexts())}`);
    });
    await spy.stop();
    const calls = await spy.calls();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, "reveal_path");
    assert.equal(path.normalize(calls[0].args.path).toLowerCase(), path.normalize(target).toLowerCase());
    assert.equal(await page.getByRole("alert").filter({ hasText: "No se pudo abrir la ubicación" }).count(), 0);
  });

  it("el comando reveal_path del backend real rechaza lo que no es un archivo local (sin lanzar nada)", async () => {
    await resetApp();
    const missing = await rawInvoke("reveal_path", { path: path.join(WORK, "no-existe.pdf") });
    assert.match(missing.error, /ya no existe/);
    const folder = await rawInvoke("reveal_path", { path: WORK });
    assert.match(folder.error, /ya no existe/, "una carpeta no es un archivo");
    const unc = await rawInvoke("reveal_path", { path: "\\\\servidor\\share\\a.pdf" });
    assert.match(unc.error, /rutas locales/);
  });

  it("si el comando falla, la fila lo dice en pantalla", async () => {
    const files = await load(2);
    fs.rmSync(files[0]); // la copia desaparece tras cargarla (es nuestra copia, no el corpus)
    await page.getByRole("button", { name: `Abrir ubicación de ${path.basename(files[0])}` }).click();
    await page.getByText(/No se pudo abrir la ubicación: El archivo ya no existe/).waitFor();
    await shot("78-ubicacion-no-disponible");
  });
});

describe("aviso de «Probar con un ejemplo»", () => {
  it("no tapa el indicador de pasos, el título ni los botones de unir, y se lee entero", async () => {
    await resetApp({ onboarded: false, destination: "" });
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Siguiente" }).click();
    await dialog.getByRole("button", { name: "Siguiente" }).click();
    await dialog.getByRole("button", { name: "Probar con un ejemplo" }).click();
    await dialog.waitFor({ state: "detached" });
    const toast = page.locator("[data-sonner-toast]").first();
    await toast.waitFor();
    await page.getByText("05_informe_danado.pdf").first().waitFor();
    await page.getByRole("button", { name: /^Unir/ }).waitFor();
    await new Promise((r) => setTimeout(r, 700)); // termina la animación de entrada
    const rect = (loc) => loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const t = await rect(toast);
    const view = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= view.w && t.y + t.h <= view.h, "el aviso cabe entero en la ventana");
    for (const [name, loc] of [
      ["indicador de pasos", page.getByRole("list", { name: "Progreso de la unión" })],
      ["título", page.getByRole("heading", { name: "Nuevo lote" })],
      ["botón Unir", page.getByRole("button", { name: /^Unir/ })],
      ["botón Añadir PDFs", page.getByRole("button", { name: "Añadir PDFs" })],
    ]) {
      assert.ok(!hit(t, await rect(loc)), `el aviso no debe cubrir el ${name}`);
    }
    assert.ok(t.w >= 280, `el aviso conserva un ancho legible (${Math.round(t.w)} px)`);
    await shot("79-aviso-ejemplo-abajo");
  });
});
