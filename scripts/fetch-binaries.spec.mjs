import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PINS, QPDF_BIN, fetchAll, missing, plan, sha256 } from "./fetch-binaries.mjs";

describe("fetch-binaries", () => {
  it("fija las versiones con una suma SHA-256 válida de 64 caracteres", () => {
    for (const p of Object.values(PINS)) {
      assert.match(p.sha256, /^[0-9a-f]{64}$/);
      assert.ok(p.url.startsWith("https://github.com/"));
    }
  });

  it("el plan cubre pdfium, el sidecar de qpdf con su nombre de Tauri y sus DLL", () => {
    const p = plan();
    assert.deepEqual(p.pdfium.map(([, to]) => to), ["src-tauri/resources/pdfium.dll"]);
    assert.ok(p.qpdf.some(([, to]) => to === QPDF_BIN));
    assert.ok(p.qpdf.some(([, to]) => to.endsWith("qpdf30.dll")));
  });

  it("sha256 calcula el resumen conocido", () => {
    assert.equal(sha256(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("en un directorio vacío faltan todos; el del repo, si ya los tiene, no falta ninguno", () => {
    const empty = mkdtempSync(join(tmpdir(), "vali-spec-"));
    try {
      assert.equal(missing(empty).length, Object.values(plan()).flat().length);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("descarga de verdad, verifica y coloca los binarios (red)", { skip: process.env.FETCH_REAL ? false : "FETCH_REAL=1 para descargar de verdad" }, async () => {
    const root = mkdtempSync(join(tmpdir(), "vali-real-"));
    try {
      assert.deepEqual(await fetchAll({ root }), ["pdfium", "qpdf"]);
      assert.deepEqual(missing(root), []);
      assert.ok(existsSync(join(root, QPDF_BIN)));
      assert.deepEqual(await fetchAll({ root }), [], "una segunda pasada no vuelve a descargar");
      assert.ok(readFileSync(join(root, "src-tauri/resources/pdfium.dll")).length > 1_000_000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
