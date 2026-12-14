// Spec D (cifrado de salida): ventana real y qpdf real. El panel de reglas ofrece «Cifrar los lotes»; al pulsar Unir se pide la clave en un
// diálogo; el PDF sale AES-256 y solo abre con la clave; la clave no aparece en ajustes, historial, perfiles, reportes ni en ningún archivo de datos.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, joinButton, listDir, makeInput, page, pagesOf, QPDF, resetApp, shot, TEST_PASSWORD, useApp, waitFor } from "./harness.mjs";
import { heading, load, parseCsv, runAndWait } from "./lote-b.mjs";

useApp();

const SET = { maxPages: 50, maxBytes: null, slackPercent: 0, indexSheet: false, summary: true, bookmarks: true, encryptOutput: true };
const outputs = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
/** Código de salida de qpdf (0 y 3 = abre; 2 = no se pudo abrir). */
function qpdfCode(...args) {
  try {
    execFileSync(QPDF, args, { stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status ?? -1;
  }
}
const dialog = () => page.getByTestId("encrypt-dialog");

/** Todos los archivos bajo una carpeta (recursivo). */
function allFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** Que la clave no esté en NINGÚN archivo de datos de la app ni de salida (texto o PDF cifrado). */
function assertNoPasswordAnywhere() {
  const needle = Buffer.from(TEST_PASSWORD);
  for (const f of [...allFiles(APPDATA), ...allFiles(DEST)]) {
    if (/\.(pdf)$/i.test(f) && fs.readFileSync(f).includes(needle)) assert.fail(`la clave aparece en ${f}`);
    if (!/\.pdf$/i.test(f) && fs.statSync(f).size < 50_000_000 && fs.readFileSync(f).includes(needle)) assert.fail(`la clave aparece en ${f}`);
  }
}

describe("cifrado de salida (spec D)", () => {
  it("el panel de reglas ofrece «Cifrar los lotes» con sus permisos y se puede apagar", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 3 }]);
    await load([a], { ...SET, encryptOutput: false });
    const sw = page.getByRole("switch", { name: "Cifrar los lotes" });
    await sw.waitFor();
    assert.equal(await page.getByTestId("encrypt-perms").count(), 0, "los permisos solo aparecen encendido");
    await sw.click();
    await page.getByTestId("encrypt-perms").waitFor();
    await page.getByRole("switch", { name: "Imprimir" }).waitFor();
    await page.getByTestId("encrypt-note").waitFor();
    await sw.click();
    await waitFor(async () => (await page.getByTestId("encrypt-perms").count()) === 0, "los permisos desaparecen");
  });

  it("Unir pide la clave en un diálogo; con ella el PDF sale AES-256 y sin ella no abre", async () => {
    const [a, b] = makeInput([{ name: "a.pdf", pages: 3 }, { name: "b.pdf", pages: 4 }]);
    await load([a, b], SET);
    await joinButton().click();
    await dialog().waitFor();
    const confirm = dialog().getByRole("button", { name: "Cifrar y unir" });
    assert.equal(await confirm.isDisabled(), true, "sin clave no se puede continuar");
    await dialog().getByLabel("Contraseña para abrir").fill(TEST_PASSWORD);
    await dialog().getByLabel("Repetir contraseña").fill("otra");
    await dialog().getByRole("alert").waitFor();
    assert.equal(await confirm.isDisabled(), true, "no coinciden");
    await dialog().getByLabel("Repetir contraseña").fill(TEST_PASSWORD);
    await waitFor(async () => (await confirm.isEnabled()) === true, "coinciden");
    await shot("203-dialogo-cifrado");
    await confirm.click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    await heading("Todo unido correctamente").waitFor();

    const [out] = outputs();
    const file = path.join(DEST, out);
    assert.equal(qpdfCode("--check", file), 2, "sin la clave no abre");
    assert.equal(qpdfCode(`--password=${TEST_PASSWORD}`, "--check", file), 0, "con la clave abre");
    const info = execFileSync(QPDF, [`--password=${TEST_PASSWORD}`, "--show-encryption", file]).toString();
    assert.match(info, /R = 6/);
    assert.match(info, /AESv3/);
    assert.equal(Number(execFileSync(QPDF, [`--password=${TEST_PASSWORD}`, "--show-npages", file]).toString().trim()), 7);
    const outline = JSON.parse(execFileSync(QPDF, [`--password=${TEST_PASSWORD}`, "--json=2", "--json-key=outlines", file]).toString()).outlines;
    assert.deepEqual(outline.map((o) => o.title), ["a", "b"], "los marcadores sobreviven al cifrado");
    await page.getByTestId("encrypted-badge").first().waitFor();
    assert.ok(!listDir(DEST).some((f) => /\.(part2?|args|json)$/.test(f)), "sin restos");
    const csv = listDir(DEST).find((f) => /^Resumen_.*\.csv$/.test(f));
    assert.ok(csv, "hay resumen");
    assert.match(fs.readFileSync(path.join(DEST, csv), "utf8"), /cifrado_salida";"sí \(AES-256\)/);
  });

  it("la clave no queda en ajustes, historial, perfiles, reportes ni en ningún archivo", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 3 }]);
    await load([a], SET);
    await joinButton().click();
    await dialog().waitFor();
    await dialog().getByLabel("Contraseña para abrir").fill(TEST_PASSWORD);
    await dialog().getByLabel("Repetir contraseña").fill(TEST_PASSWORD);
    await dialog().getByRole("button", { name: "Cifrar y unir" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    // El historial se escribe al terminar: se espera a que exista con la entrada.
    await waitFor(() => fs.existsSync(path.join(APPDATA, "history.json")) && fs.readFileSync(path.join(APPDATA, "history.json"), "utf8").includes("entries"), "historial escrito");
    const history = fs.readFileSync(path.join(APPDATA, "history.json"), "utf8");
    assert.match(history, /"encrypted":\s*true/, "el historial sabe que se cifró, solo eso");
    const settings = fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8");
    assert.match(settings, /"encryptOutput":\s*true/);
    assertNoPasswordAnywhere();
    // Y tampoco en el DOM tras terminar.
    assert.equal(await page.getByText(TEST_PASSWORD).count(), 0);
    assert.equal(await page.locator(`input[value="${TEST_PASSWORD}"]`).count(), 0);
  });

  it("cancelar el diálogo no une nada ni deja archivos", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 3 }]);
    await load([a], SET);
    await joinButton().click();
    await dialog().waitFor();
    await dialog().getByLabel("Contraseña para abrir").fill(TEST_PASSWORD);
    await dialog().getByRole("button", { name: "Cancelar" }).click();
    await waitFor(async () => (await dialog().count()) === 0, "el diálogo se cierra");
    assert.deepEqual(outputs(), []);
    // Al volver a abrirlo no queda nada escrito.
    await joinButton().click();
    await dialog().waitFor();
    assert.equal(await dialog().getByLabel("Contraseña para abrir").inputValue(), "");
    await page.keyboard.press("Escape");
  });

  it("solo con la clave de permisos el PDF abre sin clave pero conserva las restricciones", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 2 }]);
    await load([a], { ...SET, encryptCopy: false });
    await joinButton().click();
    await dialog().waitFor();
    await dialog().getByLabel("Contraseña de permisos").fill(TEST_PASSWORD);
    await dialog().getByRole("button", { name: "Cifrar y unir" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const file = path.join(DEST, outputs()[0]);
    assert.equal(qpdfCode("--check", file), 0, "abre sin clave");
    assert.equal(pagesOf(file), 2);
    const info = execFileSync(QPDF, ["--show-encryption", file]).toString();
    assert.match(info, /extract for any purpose: not allowed/);
  });

  it("sin el cifrado pedido no hay diálogo y el PDF sale en claro", async () => {
    const [a] = makeInput([{ name: "a.pdf", pages: 2 }]);
    await load([a], { ...SET, encryptOutput: false });
    await runAndWait();
    assert.equal(await dialog().count(), 0);
    assert.equal(qpdfCode("--check", path.join(DEST, outputs()[0])), 0);
    await resetApp({});
  });
});
