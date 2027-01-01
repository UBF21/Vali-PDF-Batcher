import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MARKER, PINS, QPDF_BIN, fetchAll, missing, outdated, plan, sha256 } from "./fetch-binaries.mjs";

const withRoot = async (body) => {
  const root = mkdtempSync(join(tmpdir(), "vali-spec-"));
  try {
    await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

/** Deja todos los destinos del plan creados (vacíos) y, si se pide, el marcador con las sumas dadas. */
function install(root, marker) {
  for (const [, to] of Object.values(plan()).flat()) {
    mkdirSync(join(root, to, ".."), { recursive: true });
    writeFileSync(join(root, to), "x");
  }
  if (marker) writeFileSync(join(root, MARKER), JSON.stringify(marker));
}

const sums = () => Object.fromEntries(Object.entries(PINS).map(([n, p]) => [n, p.sha256]));

describe("fetch-binaries", () => {
  it("fija las versiones con una suma SHA-256 válida de 64 caracteres", () => {
    for (const p of Object.values(PINS)) {
      assert.match(p.sha256, /^[0-9a-f]{64}$/);
      assert.ok(p.url.startsWith("https://github.com/"));
    }
  });

  it("el plan cubre pdfium, el sidecar de qpdf con su nombre de Tauri y sus DLL, con la versión de la URL", () => {
    const p = plan();
    assert.deepEqual(p.pdfium.map(([, to]) => to), ["src-tauri/resources/pdfium.dll"]);
    assert.ok(p.qpdf.some(([, to]) => to === QPDF_BIN));
    assert.ok(p.qpdf.some(([, to]) => to.endsWith("qpdf30.dll")));
    const version = PINS.qpdf.url.match(/\/v([\d.]+)\//)[1];
    assert.ok(p.qpdf.every(([from]) => from.startsWith(`qpdf-${version}-msvc64/bin/`)));
  });

  it("sha256 calcula el resumen conocido", () => {
    assert.equal(sha256(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("en un directorio vacío faltan todos los archivos y hay que bajar los dos paquetes", () =>
    withRoot((root) => {
      assert.equal(missing(root).length, Object.values(plan()).flat().length);
      assert.deepEqual(outdated(root), ["pdfium", "qpdf"]);
    }));

  it("con todo instalado y el marcador al día no hay nada que bajar", () =>
    withRoot(async (root) => {
      install(root, sums());
      assert.deepEqual(missing(root), []);
      assert.deepEqual(outdated(root), []);
      assert.deepEqual(await fetchAll({ root, fetchFn: () => assert.fail("no debía descargar") }), []);
    }));

  it("si lo instalado viene de otra versión (marcador distinto o ausente) se vuelve a bajar", () =>
    withRoot((root) => {
      install(root, { ...sums(), qpdf: "0".repeat(64) });
      assert.deepEqual(outdated(root), ["qpdf"]);
      rmSync(join(root, MARKER));
      assert.deepEqual(outdated(root), ["pdfium", "qpdf"]);
    }));

  it("rechaza una descarga cuya suma no coincide y no deja nada instalado ni temporales", () =>
    withRoot(async (root) => {
      const bad = async () => ({ ok: true, arrayBuffer: async () => Buffer.from("otro contenido") });
      await assert.rejects(fetchAll({ root, fetchFn: bad }), /SHA-256 no coincide/);
      assert.equal(missing(root).length, Object.values(plan()).flat().length);
      assert.equal(existsSync(join(root, MARKER)), false);
    }));

  it("un error HTTP se propaga con el código", () =>
    withRoot(async (root) => {
      const down = async () => ({ ok: false, status: 503 });
      await assert.rejects(fetchAll({ root, fetchFn: down }), /HTTP 503/);
    }));

  it("descarga de verdad, verifica y coloca los binarios (red)", { skip: process.env.FETCH_REAL ? false : "FETCH_REAL=1 para descargar de verdad" }, () =>
    withRoot(async (root) => {
      assert.deepEqual(await fetchAll({ root }), ["pdfium", "qpdf"]);
      assert.deepEqual(missing(root), []);
      assert.deepEqual(outdated(root), []);
      assert.deepEqual(await fetchAll({ root }), [], "una segunda pasada no vuelve a descargar");
      const left = readdirSync(join(root, "src-tauri/binaries")).filter((f) => f.endsWith(".tmp"));
      assert.deepEqual(left, [], "no quedan temporales");
    }));
});
