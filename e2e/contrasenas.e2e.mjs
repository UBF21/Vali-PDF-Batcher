// PDFs con contraseña (spec §6) con facturas reales: una copia protegida con clave y otra descarga interrumpida.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { corpusPdfs, DEST, drop, joinButton, listDir, pagesOf, page, qpdf, resetApp, shot, TEST_PASSWORD, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

const corpus = corpusPdfs();
const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

const LOCKED = "factura_protegida.pdf";
const field = (name) => page.getByRole("textbox", { name: `Contraseña de ${name}` });
const tryBtn = (name) => page.getByRole("button", { name: `Probar ${name}` });

let seq = 0;
/** Tres facturas reales (copiadas), una protegida con clave y una descarga cortada, todas en una carpeta propia. */
function stage() {
  const dir = path.join(WORK, `contrasenas-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const copy = (i, name) => {
    const target = path.join(dir, name);
    fs.copyFileSync(corpus[i], target);
    return target;
  };
  const a = copy(0, "a1_factura.pdf");
  const b = copy(1, "a3_factura.pdf");
  const plain = copy(2, "tmp_para_cifrar.pdf");
  qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, path.join(dir, LOCKED));
  fs.rmSync(plain);
  const broken = copy(3, "a4_cortada.pdf");
  fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
  return [a, b, path.join(dir, LOCKED), broken];
}

async function load() {
  await resetApp();
  await drop(stage());
  await field(LOCKED).waitFor();
}

describe("PDFs con contraseña (spec §6)", { skip }, () => {
  it("el protegido y el cortado quedan pendientes y no cuentan en el plan", async () => {
    await load();
    await page.getByText("a4_cortada.pdf").waitFor();
    await page.getByText(/2 pendientes/).waitFor();
    await shot("30-pendientes-cifrado-y-danado");
  });

  it("una contraseña incorrecta muestra el error en la fila y permite reintentar sin límite", async () => {
    await load();
    for (const intento of ["factura2026", "diciembre"]) {
      await field(LOCKED).fill(intento);
      await tryBtn(LOCKED).click();
      await page.getByRole("alert").filter({ hasText: "Contraseña incorrecta" }).waitFor();
    }
    await shot("31-contrasena-incorrecta");
  });

  it("la contraseña correcta desbloquea el documento, recalcula el plan y avisa que la salida va sin clave", async () => {
    await load();
    await field(LOCKED).fill(TEST_PASSWORD);
    await field(LOCKED).press("Enter");
    await waitFor(async () => (await field(LOCKED).count()) === 0, "el campo desaparece al desbloquear");
    await page.getByText(/3 págs/).first().waitFor();
    await page.getByText("Los lotes se guardarán sin contraseña.").waitFor();
    await shot("32-desbloqueado");
  });

  it("la contraseña común se aplica a todos los cifrados", async () => {
    await load();
    await page.getByRole("textbox", { name: /Contraseña común/ }).fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Aplicar a todos" }).click();
    await waitFor(async () => (await field(LOCKED).count()) === 0, "el cifrado se desbloquea");
  });

  it("une con el protegido desbloqueado y deja fuera el cortado: el lote sale sin clave y se abre", async () => {
    await load();
    await field(LOCKED).fill(TEST_PASSWORD);
    await tryBtn(LOCKED).click();
    await waitFor(async () => (await field(LOCKED).count()) === 0, "desbloqueo");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 60000 });
    const files = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(files.length, 1, `un lote: ${files}`);
    assert.match(files[0], /p3/, "tres facturas de una página; la cortada queda fuera");
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
    const out = path.join(DEST, files[0]);
    assert.equal(pagesOf(out), 3);
    assert.match(qpdf("--show-encryption", out), /not encrypted/i, "el lote sale sin cifrar");
    await shot("33-resultado");
  });
});
