// P2 (destino por defecto con varios orígenes): ventana real. Con orígenes en carpetas distintas se propone la última carpeta usada si
// sigue existiendo y es escribible; si no, la carpeta común; si es la raíz de la unidad, no se propone nada y se pide elegir. La pista
// bajo la barra dice de dónde viene la sugerencia. `dir_status` solo comprueba carpetas existentes y no deja archivos.
// Se corre a mano con `node --test --test-concurrency=1 e2e/destino-defecto.e2e.mjs`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, buildPdf, DEST, drop, joinButton, listDir, page, rawInvoke, resetApp, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

/** Crea un PDF en cada subcarpeta de una raíz propia de la prueba. */
function sources(root, dirs) {
  return dirs.map((d, i) => {
    const dir = path.join(root, d);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `doc${i + 1}.pdf`);
    fs.writeFileSync(file, buildPdf(`doc${i + 1}`, 2));
    return file;
  });
}
const hint = () => page.getByTestId("dest-hint");
const destButton = () => page.getByRole("button", { name: /Guardar en/ });
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const unitReady = (what) => waitFor(async () => (await joinButton().isEnabled()) === true, what, 30000);

describe("destino por defecto con varios orígenes (P2)", () => {
  it("sin última carpeta propone la carpeta común más «Unidos» y la pista lo dice", async () => {
    const root = path.join(WORK, "origenes-a");
    const files = sources(root, ["uno", "dos"]);
    await resetApp({ destination: "", lastDestination: "" });
    await drop(files);
    await unitReady("Unir queda habilitado con el destino propuesto");
    assert.ok((await destButton().textContent())?.includes(path.join(root, "Unidos")), "propone <común>\\Unidos");
    assert.equal(await hint().getAttribute("data-hint"), "common");
  });

  it("con una última carpeta que existe y se puede escribir la propone, con la pista «la última carpeta que usaste»", async () => {
    const root = path.join(WORK, "origenes-b");
    const files = sources(root, ["uno", "dos"]);
    await resetApp({ destination: "", lastDestination: DEST });
    fs.mkdirSync(DEST, { recursive: true });
    await drop(files);
    await waitFor(async () => (await hint().count()) > 0, "aparece la pista");
    assert.equal(await hint().getAttribute("data-hint"), "last");
    assert.match((await hint().textContent()) ?? "", /última carpeta que usaste/);
    assert.ok((await destButton().textContent())?.includes(DEST));
  });

  it("si la última carpeta ya no existe se usa la común, sin crear la carpeta ausente", async () => {
    const root = path.join(WORK, "origenes-c");
    const files = sources(root, ["uno", "dos"]);
    const gone = path.join(WORK, "borrada-e2e");
    await resetApp({ destination: "", lastDestination: gone });
    await drop(files);
    await unitReady("Unir habilitado");
    assert.equal(await hint().getAttribute("data-hint"), "common");
    assert.equal(fs.existsSync(gone), false, "consultar no crea la carpeta");
  });

  it("dir_status informa existe/escribible/local y no deja archivos de prueba en la carpeta", async () => {
    fs.mkdirSync(DEST, { recursive: true });
    const before = listDir(DEST);
    const ok = await rawInvoke("dir_status", { path: DEST });
    assert.deepEqual(ok.ok, { exists: true, writable: true, local: true });
    assert.deepEqual(listDir(DEST), before, "no queda ningún archivo");
    const missing = await rawInvoke("dir_status", { path: path.join(WORK, "no-existe-e2e") });
    assert.equal(missing.ok?.exists, false);
    assert.equal(fs.existsSync(path.join(WORK, "no-existe-e2e")), false);
    const net = await rawInvoke("dir_status", { path: "\\\\servidor-e2e\\recurso" });
    assert.ok(net.error || net.ok?.local === false, "una ruta de red no se da por local");
  });

  it("tras unir, la carpeta usada queda como «última» en los ajustes y no se guarda en los perfiles", async () => {
    const root = path.join(WORK, "origenes-d");
    const files = sources(root, ["uno"]);
    await resetApp({ destination: DEST, lastDestination: "" });
    await drop(files);
    await unitReady("Unir habilitado");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    await waitFor(async () => settingsFile().lastDestination === DEST, "se guarda lastDestination");
    const profiles = fs.existsSync(path.join(APPDATA, "profiles.json")) ? fs.readFileSync(path.join(APPDATA, "profiles.json"), "utf8") : "";
    assert.ok(!profiles.includes("lastDestination"));
  });
});
