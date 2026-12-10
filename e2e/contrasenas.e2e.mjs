import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, listDir, makeInput, page, QPDF, resetApp, shot, TEST_PASSWORD, useApp, waitFor } from "./harness.mjs";

useApp();

const field = (name) => page.getByRole("textbox", { name: `Contraseña de ${name}` });
const tryBtn = (name) => page.getByRole("button", { name: `Probar ${name}` });

const INPUT = [
  { name: "a1_contrato.pdf", pages: 20 },
  { name: "a2_secreto.pdf", pages: 10, encrypt: TEST_PASSWORD },
  { name: "a3_informe.pdf", pages: 15 },
  { name: "a4_roto.pdf", pages: 5, damage: true },
];

async function load() {
  await resetApp();
  await drop(makeInput(INPUT));
  await field("a2_secreto.pdf").waitFor();
}

describe("PDFs con contraseña (spec §6)", () => {
  it("el cifrado y el dañado quedan pendientes y no cuentan en el plan", async () => {
    await load();
    await page.getByText("a4_roto.pdf").waitFor();
    await page.getByText(/2 pendientes/).waitFor();
    await shot("30-pendientes-cifrado-y-danado");
  });

  it("una contraseña incorrecta muestra el error en la fila y permite reintentar sin límite", async () => {
    await load();
    for (const intento of ["mala-1", "mala-2"]) {
      await field("a2_secreto.pdf").fill(intento);
      await tryBtn("a2_secreto.pdf").click();
      await page.getByRole("alert").filter({ hasText: "Contraseña incorrecta" }).waitFor();
    }
    await shot("31-contrasena-incorrecta");
  });

  it("la contraseña correcta desbloquea el documento, recalcula el plan y avisa que la salida va sin clave", async () => {
    await load();
    await field("a2_secreto.pdf").fill(TEST_PASSWORD);
    await field("a2_secreto.pdf").press("Enter");
    await waitFor(async () => (await field("a2_secreto.pdf").count()) === 0, "el campo desaparece al desbloquear");
    await page.getByText(/45 págs/).first().waitFor();
    await page.getByText("Los lotes se guardarán sin contraseña.").waitFor();
    await shot("32-desbloqueado");
  });

  it("la contraseña común se aplica a todos los cifrados", async () => {
    await load();
    await page.getByRole("textbox", { name: /Contraseña común/ }).fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Aplicar a todos" }).click();
    await waitFor(async () => (await field("a2_secreto.pdf").count()) === 0, "el cifrado se desbloquea");
  });

  it("une con el cifrado desbloqueado y deja fuera el dañado: el lote se abre sin contraseña", async () => {
    await load();
    await field("a2_secreto.pdf").fill(TEST_PASSWORD);
    await tryBtn("a2_secreto.pdf").click();
    await waitFor(async () => (await field("a2_secreto.pdf").count()) === 0, "desbloqueo");
    await page.getByRole("button", { name: /^Unir/ }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 60000 });
    const files = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(files.length, 1, `un lote: ${files}`);
    assert.match(files[0], /p45/, "20 + 10 + 15 páginas; el dañado queda fuera");
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), [], "sin .part");
    const out = path.join(DEST, files[0]);
    assert.equal(execFileSync(QPDF, ["--show-npages", out]).toString().trim(), "45");
    assert.match(execFileSync(QPDF, ["--show-encryption", out]).toString(), /not encrypted/i, "el lote sale sin cifrar");
    await shot("33-resultado");
  });
});
