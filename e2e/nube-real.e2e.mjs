// OneDrive «solo en la nube» con marcadores de posición REALES de Windows (spec §13), sin atributos simulados con `attrib`.
// No hay OneDrive con sesión iniciada en esta máquina, así que un proveedor de pruebas (el ejemplo `cloud_provider` de src-tauri) se
// registra con la API de archivos en la nube de Windows (cldflt, la misma que usa OneDrive «Archivos a petición») y crea marcadores sin
// hidratar: Windows les pone RECALL_ON_DATA_ACCESS y leerlos los descarga de verdad. La app los detecta sin leerlos (no se hidratan),
// los marca y no los une; si el usuario los descarga, ya se unen. Lo que sigue sin demostrar es OneDrive en sí (ver la guía manual 7.6).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { copyReal, corpusPdfs, DEST, drop, joinButton, listDir, page, pagesOf, resetApp, ROOT, shot, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

const PROVIDER = path.join(ROOT, "src-tauri", "target", "debug", "examples", "cloud_provider.exe");
const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : fs.existsSync(PROVIDER) ? false : `falta ${PROVIDER} (cargo build --example cloud_provider)`;
/** Atributos de archivo de Windows (número): RECALL_ON_DATA_ACCESS es 0x400000. */
const attrs = (f) => Number(execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", `[int](Get-Item -LiteralPath '${f}').Attributes`], { encoding: "utf8" }).trim());
const RECALL = 0x400000;
const isPlaceholder = (f) => (attrs(f) & RECALL) !== 0;

let provider;
let cloudDir;
const names = ["nube-1.pdf", "nube-2.pdf"];

describe("marcadores de posición reales de la API de archivos en la nube de Windows (spec §13)", { skip }, () => {
  before(async () => {
    cloudDir = path.join(WORK, "nube-real");
    fs.mkdirSync(cloudDir, { recursive: true });
    provider = spawn(PROVIDER, [cloudDir, corpusPdfs()[0], ...names], { stdio: ["pipe", "pipe", "inherit"] });
    await new Promise((resolve, reject) => {
      provider.stdout.on("data", (b) => String(b).includes("READY") && resolve());
      provider.on("exit", (c) => reject(new Error(`el proveedor salió con ${c}`)));
      setTimeout(() => reject(new Error("el proveedor no arrancó")), 15000);
    });
  });
  after(() => {
    provider?.stdin.end();
  });

  it("Windows los marca RECALL_ON_DATA_ACCESS; la app los avisa, no los descarga y une solo los locales", async () => {
    for (const n of names) assert.ok(isPlaceholder(path.join(cloudDir, n)), `${n} es un marcador sin hidratar`);
    await resetApp();
    const local = copyReal(2);
    const cloud = names.map((n) => path.join(cloudDir, n));
    await drop([...local, ...cloud]);
    for (const f of [...local, ...cloud]) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    const notice = page.getByTestId("cloud-notice");
    await notice.waitFor();
    assert.match((await notice.textContent()) ?? "", /2 documentos están solo en la nube \(OneDrive\) y no se unirán/);
    const row = page.locator("[data-row]").filter({ hasText: names[0] });
    assert.match((await row.textContent()) ?? "", /Solo en la nube · no se unirá/);
    await shot("209-nube-marcadores-reales");
    // Analizar y listar NO los descargó.
    for (const n of names) assert.ok(isPlaceholder(path.join(cloudDir, n)), `${n} sigue sin hidratar tras analizarlo`);

    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(lots.length, 1);
    assert.equal(pagesOf(path.join(DEST, lots[0])), pagesOf(local[0]) + pagesOf(local[1]), "el lote suma solo los dos documentos locales");
    for (const n of names) assert.ok(isPlaceholder(path.join(cloudDir, n)), `${n} sigue sin hidratar tras unir`);
  });

  it("tras descargar uno de verdad (Windows pide los datos al proveedor), la app ya lo une como local", async () => {
    await resetApp();
    const hydrated = path.join(cloudDir, names[0]);
    const bytes = fs.readFileSync(hydrated); // leerlo dispara la descarga real
    assert.ok(bytes.length > 1000);
    assert.ok(!isPlaceholder(hydrated), "ya no es un marcador sin hidratar");
    const local = copyReal(1);
    await drop([...local, hydrated, path.join(cloudDir, names[1])]);
    for (const n of [path.basename(local[0]), ...names]) await page.getByText(n, { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    assert.match((await page.getByTestId("cloud-notice").textContent()) ?? "", /1 documento está solo en la nube/);
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(lots.length, 1);
    assert.equal(pagesOf(path.join(DEST, lots[0])), pagesOf(local[0]) + pagesOf(hydrated), "el descargado sí se une");
  });
});
