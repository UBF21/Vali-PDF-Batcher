// Caso de uso real: cierre de mes con facturas electrónicas verdaderas. Se parte de PDFs reales del corpus
// (copiados: los originales no se tocan) y de variantes que una persona se encuentra de verdad: una factura
// guardada dos veces, una descarga interrumpida, un PDF protegido con clave y otro con permisos restringidos.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { corpusPdfs, DEST, drop, joinButton, listDir, pagesOf, page, qpdf, resetApp, shot, TEST_PASSWORD, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

const corpus = corpusPdfs();
const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const field = (name) => page.getByRole("textbox", { name: `Contraseña de ${name}` });

/** Carpeta «Facturas» con una subcarpeta por RUC, como las guardaría una persona, más las variantes reales. */
function stageMonth() {
  const root = path.join(WORK, "Facturas-diciembre");
  fs.rmSync(root, { recursive: true, force: true });
  const put = (src, name) => {
    const ruc = path.basename(src).split("_")[0];
    const dir = path.join(root, ruc);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, name ?? path.basename(src));
    fs.copyFileSync(src, target);
    return target;
  };
  const real = corpus.map((f) => put(f));
  const base = (i) => path.basename(corpus[i], ".pdf");
  put(corpus[0], `${base(0)} (copia).pdf`); // guardada dos veces
  const interrupted = put(corpus[1], `${base(1)}_incompleto.pdf`); // descarga interrumpida
  fs.writeFileSync(interrupted, fs.readFileSync(interrupted).subarray(0, 18000));
  const locked = put(corpus[2], `${base(2)}_protegido.pdf`); // protegido con clave
  const plain = `${locked}.tmp`;
  fs.renameSync(locked, plain);
  qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
  fs.rmSync(plain);
  const restricted = put(corpus[3], `${base(3)}_solo_lectura.pdf`); // permisos restringidos, abre sin clave
  const open = `${restricted}.tmp`;
  fs.renameSync(restricted, open);
  qpdf("--encrypt", "", "dueno-e2e", "256", "--print=none", "--modify=none", "--extract=n", "--", open, restricted);
  fs.rmSync(open);
  return { root, real, locked, restricted };
}

describe("cierre de mes con facturas reales", { skip }, () => {
  it("carpeta con subcarpetas: duplicado, solo lectura, protegido e incompleto, unido en lotes de 5 páginas", async () => {
    await resetApp();
    const { root, real } = stageMonth();
    const before = new Map(real.map((f) => [f, sha(f)]));

    await drop([root]);
    await page.getByText(/_incompleto\.pdf/).waitFor();
    await shot("50-mes-cargado");

    // Pendientes reales: el protegido pide clave y el incompleto no se puede abrir.
    await field(path.basename(corpus[2], ".pdf") + "_protegido.pdf").waitFor();
    await page.getByText(/no se unirá/).first().waitFor();
    await page.getByText("Solo lectura", { exact: true }).first().waitFor();

    // Un límite de 5 páginas por lote, escrito como lo haría la persona.
    await page.getByLabel("Máx. páginas por lote").fill("5");
    // Verificar duplicados: la factura guardada dos veces se marca y se quita con un clic.
    await page.getByRole("checkbox", { name: /Verificar duplicados/ }).check();
    await page.getByText("Duplicado", { exact: true }).first().waitFor();
    await shot("51-duplicado-detectado");
    await page.getByRole("button", { name: "Quitar duplicados" }).click();
    await waitFor(async () => (await page.getByText("Duplicado", { exact: true }).count()) === 0, "se quita el duplicado");

    // Desbloquea la factura protegida con su clave.
    const lockedName = path.basename(corpus[2], ".pdf") + "_protegido.pdf";
    await field(lockedName).fill(TEST_PASSWORD);
    await field(lockedName).press("Enter");
    await waitFor(async () => (await field(lockedName).count()) === 0, "se desbloquea la protegida");
    await shot("52-listo-para-unir");

    // 11 facturas + la de solo lectura + la protegida desbloqueada = 13 páginas; el incompleto queda fuera.
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    await shot("53-mes-unido");

    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    const pages = lots.map((f) => pagesOf(path.join(DEST, f)));
    assert.equal(pages.reduce((a, b) => a + b, 0), 13, `páginas por lote: ${pages}`);
    assert.ok(pages.every((p) => p <= 5), `ningún lote pasa de 5 páginas: ${pages}`);
    assert.equal(lots.length, 3, `13 páginas con límite 5: ${lots}`);
    for (const f of lots) {
      assert.match(qpdf("--show-encryption", path.join(DEST, f)), /not encrypted/i, `${f} sale sin cifrar`);
      qpdf("--check", path.join(DEST, f));
    }
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
    // Los originales, intactos: mismo contenido que antes.
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} no debe cambiar`);
  });
});
