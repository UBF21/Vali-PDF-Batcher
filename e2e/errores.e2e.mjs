// Lote E: casos de error de la unión en la ventana real (spec §13): destino imposible o sin permisos, ruta no válida,
// PDF que desaparece o se rompe después de cargarlo. Mejor esfuerzo con informe: un problema nunca aborta el resto.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, joinButton, listDir, page, shot, useApp, waitFor, WORK } from "./harness.mjs";
import { copies, corpus, load, lotFiles, sha } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const banner = (title) => page.getByRole("heading", { name: title });
const partFiles = () => listDir(DEST).filter((f) => f.endsWith(".part"));

/** Primera letra de unidad que no existe en esta máquina (para un destino que no se puede crear). */
const freeDrive = () => "ZYXWVUTSRQPONM".split("").find((l) => !fs.existsSync(`${l}:\\`));

async function expectFailure(files, destination) {
  await load(files, { destination });
  await joinButton().click();
  await banner("La unión no se pudo completar").waitFor({ timeout: 60000 });
}

describe("destino que no se puede usar", { skip }, () => {
  it("unidad inexistente: la unión falla con un mensaje, no queda nada a medias y los originales no se tocan", async () => {
    const files = copies([0, 1]);
    const before = files.map(sha);
    const drive = freeDrive();
    assert.ok(drive, "hay una letra de unidad libre");
    await expectFailure(files, `${drive}:\\sin\\unidad\\salida`);
    await shot("160-error-unidad-inexistente");
    assert.ok(!fs.existsSync(`${drive}:\\`));
    assert.deepEqual(files.map(sha), before);
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor();
  });

  it("el destino es un archivo, no una carpeta: error claro y el archivo queda intacto", async () => {
    const files = copies([0, 1]);
    const file = path.join(path.dirname(files[0]), "no-soy-carpeta.txt");
    fs.writeFileSync(file, "contenido");
    await expectFailure(files, file);
    await shot("161-error-destino-archivo");
    assert.equal(fs.readFileSync(file, "utf8"), "contenido");
  });

  it("carpeta sin permiso de escritura: ningún lote se escribe, sin .part, y se muestra el motivo", async () => {
    const files = copies([0, 1]);
    const locked = path.join(WORK, "sin-permiso");
    fs.mkdirSync(locked, { recursive: true });
    const user = process.env.USERNAME ?? os.userInfo().username;
    execFileSync("icacls", [locked, "/deny", `${user}:(W,WD,AD)`], { stdio: "ignore" });
    try {
      await expectFailure(files, locked);
      await shot("162-error-sin-permisos");
    } finally {
      execFileSync("icacls", [locked, "/remove:d", user], { stdio: "ignore" });
    }
    assert.deepEqual(fs.readdirSync(locked), [], "no se escribió nada en la carpeta protegida");
  });

  it("ruta relativa o de red: el motor la rechaza antes de empezar y la ventana lo explica", async () => {
    const files = copies([0]);
    await load(files, { destination: "carpeta\\relativa" });
    await joinButton().click();
    await page.getByText(/ruta completa/).first().waitFor({ timeout: 30000 });
    await shot("163-error-ruta-relativa");
    await load(files, { destination: "\\\\servidor\\recurso\\salida" });
    await joinButton().click();
    await page.getByText(/carpeta local/).first().waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole("heading", { name: "Todo unido correctamente" }).count(), 0);
  });
});

describe("PDF que cambia después de cargarlo", { skip }, () => {
  it("eliminado antes de unir: se avisa con su nombre, el resto se une y los demás originales no se tocan", async () => {
    const files = copies([0, 1, 2, 3]);
    const gone = files[1];
    const keep = files.filter((f) => f !== gone);
    const before = new Map(keep.map((f) => [f, sha(f)]));
    await load(files);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 4 ·/).waitFor();
    fs.rmSync(gone);
    await joinButton().click();
    await banner(/Unión terminada con avisos|La unión no se pudo completar/).waitFor({ timeout: 90000 });
    await page.getByText(new RegExp(path.basename(gone).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).first().waitFor();
    assert.equal(lotFiles().length, 3, "los otros tres lotes se sellaron");
    assert.deepEqual(partFiles(), []);
    for (const [f, h] of before) assert.equal(sha(f), h);
    await shot("164-error-pdf-eliminado");
  });

  it("eliminado dentro de un lote con más documentos: el lote se une con los demás y el aviso nombra al que falta", async () => {
    const files = copies([0, 1, 2]);
    const gone = files[1];
    await load(files);
    fs.rmSync(gone);
    await joinButton().click();
    await banner(/Unión terminada con avisos/).waitFor({ timeout: 90000 });
    await page.getByText(new RegExp(path.basename(gone).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).first().waitFor();
    assert.equal(lotFiles().length, 1, "el lote se selló con los documentos que quedan");
    await shot("165-error-pdf-eliminado-en-lote");
  });

  it("qpdf falla con un PDF roto sin cambiar de tamaño ni de fecha: ese lote falla con su motivo y los otros se sellan", async () => {
    const files = copies([0, 1, 2, 3]);
    const victim = files[2];
    const before = new Map(files.filter((f) => f !== victim).map((f) => [f, sha(f)]));
    await load(files);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 4 ·/).waitFor();
    // Misma longitud y misma fecha: el análisis sigue creyendo que no cambió, pero qpdf ya no puede leerlo.
    const { atime, mtime } = fs.statSync(victim);
    const bytes = fs.readFileSync(victim);
    bytes.fill(0, bytes.length - 1024);
    fs.writeFileSync(victim, bytes);
    fs.utimesSync(victim, atime, mtime);
    await joinButton().click();
    await banner("Unión terminada con avisos").waitFor({ timeout: 90000 });
    assert.equal(lotFiles().length, 3, "los lotes sanos se sellaron");
    assert.deepEqual(partFiles(), [], "el lote fallido no deja .part");
    await page.getByText(new RegExp(path.basename(victim).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).first().waitFor();
    for (const [f, h] of before) assert.equal(sha(f), h);
    await shot("166-error-qpdf-falla");
  });
});
