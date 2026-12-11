// Lote E: PDF «solo lectura» REAL (spec §5.10, §6.1): cifrado de permisos con qpdf (sin clave de apertura; imprimir,
// modificar y extraer prohibidos) a partir de facturas reales. Se detecta, se marca y se une igualmente; la salida no lleva cifrado.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { page, pagesOf, QPDF, qpdf, shot, TEST_PASSWORD, useApp, WORK } from "./harness.mjs";
import { copies, corpus, load, lotFiles, runAndWait, sha } from "./lote-b.mjs";
import { DEST } from "./harness.mjs";

useApp();

const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

/** Copia de una factura real con restricciones de permisos (clave de apertura vacía). */
function readOnlyCopy(source, name) {
  const target = path.join(path.dirname(source), name);
  try {
    execFileSync(QPDF, ["--encrypt", "", TEST_PASSWORD, "256", "--print=none", "--modify=none", "--extract=n", "--", source, target], { stdio: "ignore" });
  } catch (e) {
    if (e.status !== 3) throw e;
  }
  return target;
}

describe("PDF de solo lectura real (permisos restringidos)", { skip }, () => {
  it("qpdf confirma las restricciones; la app lo marca «Solo lectura», avisa y lo une igualmente sin cifrado", async () => {
    const [a, b, c] = copies([0, 1, 2]);
    const ro = readOnlyCopy(b, "factura_solo_lectura.pdf");
    fs.rmSync(b);
    const files = [a, ro, c];
    assert.match(qpdf("--show-encryption", ro), /print|modify|extract/i, "el PDF de prueba realmente restringe permisos");
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    await page.getByText("Solo lectura").first().waitFor();
    assert.equal(await page.getByText("Solo lectura", { exact: true }).count(), 1, "solo ese documento se marca");
    await page.getByText(/restricciones de permisos se unirá igualmente/).waitFor();
    await shot("154-solo-lectura-detectado");

    await runAndWait();
    const lots = lotFiles();
    assert.ok(lots.length >= 1, "se creó al menos un lote");
    const total = lots.map((l) => pagesOf(path.join(DEST, l))).reduce((x, y) => x + y, 0);
    const expected = [a, c].map((f) => pagesOf(f)).reduce((x, y) => x + y, 0) + Number(qpdf("--show-npages", `--password=${TEST_PASSWORD}`, ro).trim());
    assert.equal(total, expected, "el lote lleva las páginas de los tres, también las del restringido");
    for (const l of lots) {
      // Código 2 de `--is-encrypted`: no está cifrado.
      let status = 0;
      try {
        execFileSync(QPDF, ["--is-encrypted", path.join(DEST, l)], { stdio: "ignore" });
      } catch (e) {
        status = e.status;
      }
      assert.equal(status, 2, `${l}: la unión no lleva cifrado`);
    }
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
    await shot("155-solo-lectura-unido");
  });

  it("la vista Miniaturas también lo marca y no lo trata como pendiente", async () => {
    const [a, b] = copies([3, 4]);
    const ro = readOnlyCopy(b, "otra_solo_lectura.pdf");
    fs.rmSync(b);
    await load([a, ro], { view: "thumbs" });
    const grid = page.getByTestId("lot-grid");
    await grid.getByText("Solo lectura").first().waitFor();
    assert.equal(await grid.getByText(/Pendientes/).count(), 0, "no queda fuera de los lotes");
    await shot("156-solo-lectura-miniaturas");
  });
});
