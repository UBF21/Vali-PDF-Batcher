// Lote B (spec §5.5): originales (dejar / copiar / mover) sobre la ventana real y con facturas reales del corpus
// (siempre COPIAS en WORK: el corpus no se toca), más variantes reales: protegida con clave, descarga cortada y una
// factura cambiada por otro programa tras el análisis.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, joinButton, listDir, page, pagesOf, qpdf, shot, stubDialogs, useApp, waitFor, WORK, choose } from "./harness.mjs";
import { copies, corpus, heading, holdOpen, lotFiles, load, PROCESADOS, runAndWait, sha, variants } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
let seq = 0;

describe("originales: dejar / copiar / mover (spec §5.5)", { skip }, () => {
  it("«Dejarlos» (por defecto): los originales quedan intactos y no se crea «Procesados»", async () => {
    const files = copies([0, 1, 2, 3]);
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    // La opción por defecto se ve en el panel de reglas.
    assert.match(await page.getByRole("combobox", { name: "Qué hacer con los originales" }).innerText(), /Dejarlos donde están/);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.equal(await page.getByText(/originales? (copiados?|movidos?)/).count(), 0, "no dice nada de originales");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto`);
    assert.ok(!fs.existsSync(PROCESADOS), "no se crea la carpeta de originales");
    assert.equal(lotFiles().length, 1);
  });

  it("«Copiarlos»: los originales siguen en su sitio y la copia es idéntica (por hash) en «Procesados»", async () => {
    const files = copies([0, 1, 2, 3]);
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    await choose("Qué hacer con los originales", "Copiarlos a una carpeta");
    await page.getByRole("button", { name: /Carpeta de originales/ }).scrollIntoViewIfNeeded();
    await shot("80-opcion-copiar-originales");
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    await page.getByText(`4 originales copiados a ${PROCESADOS}`).waitFor();
    await shot("81-resultado-originales-copiados");
    for (const [f, h] of before) {
      assert.equal(sha(f), h, `${path.basename(f)} sigue intacto en su sitio`);
      assert.equal(sha(path.join(PROCESADOS, path.basename(f))), h, `${path.basename(f)}: copia idéntica`);
    }
    assert.equal(listDir(PROCESADOS).length, 4);
    // El lote sellado es válido y tiene las páginas de los cuatro.
    assert.equal(pagesOf(path.join(DEST, lotFiles()[0])), files.reduce((n, f) => n + pagesOf(f), 0));
  });

  it("«Moverlos»: ya no están en el origen, sí en «Procesados» con el mismo hash; el banner lo dice", async () => {
    const files = copies([0, 1, 2, 3, 4]);
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    await page.getByRole("button", { name: /Ayuda: originales/ }).focus();
    assert.match(await page.getByRole("tooltip").innerText(), /su copia está verificada/);
    await shot("82-opcion-mover-originales");
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    await page.getByText(`5 originales movidos a ${PROCESADOS}`).waitFor();
    await shot("83-resultado-originales-movidos");
    for (const [f, h] of before) {
      assert.ok(!fs.existsSync(f), `${path.basename(f)} ya no está en el origen`);
      assert.equal(sha(path.join(PROCESADOS, path.basename(f))), h, `${path.basename(f)} en «Procesados», mismo hash`);
    }
    assert.equal(lotFiles().length, 1);
    qpdf("--check", path.join(DEST, lotFiles()[0]));
  });

  it("un documento que cambió tras el análisis se excluye con aviso; los pendientes y el cambiado NO se mueven; los unidos sí", async () => {
    // Seis facturas con 3 páginas por lote = dos lotes; una del 2.º lote cambia tras el análisis y se excluye (spec §13).
    const files = copies([0, 1, 2, 3, 4, 5]);
    const { locked, broken } = variants();
    const pages = files.map(pagesOf);
    assert.ok(pages.every((p) => p === 1), `las facturas del corpus son de una página: ${pages}`);
    await load([...files, locked, broken]);
    await page.getByLabel("Máx. páginas por lote").fill("3");
    await page.getByText(/Lote 2 ·/).waitFor();
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    const before = new Map([...files, locked, broken].map((f) => [f, sha(f)]));
    // Una factura del segundo lote la modifica otro programa después del análisis.
    const changed = files[4];
    fs.appendFileSync(changed, "\n%% editada por otro programa");
    const changedHash = sha(changed);
    await runAndWait();
    await heading("Unión terminada con avisos").waitFor();
    await shot("84-resultado-lote-fallido-originales");

    // Lote 1 sellado y lote 2 sellado SIN la factura que cambió (se excluye con aviso): se mueven los cinco unidos;
    // la cambiada y los pendientes (protegido, dañado) se quedan donde estaban.
    const merged = [...files.slice(0, 4), files[5]];
    for (const f of merged) {
      assert.ok(!fs.existsSync(f), `${path.basename(f)} (unido) se movió`);
      assert.equal(sha(path.join(PROCESADOS, path.basename(f))), before.get(f));
    }
    for (const f of [changed, locked, broken]) {
      assert.ok(fs.existsSync(f), `${path.basename(f)} no debe moverse`);
      assert.ok(!fs.existsSync(path.join(PROCESADOS, path.basename(f))));
    }
    assert.equal(sha(changed), changedHash, "el archivo cambiado no se tocó");
    for (const f of [locked, broken]) assert.equal(sha(f), before.get(f));
    assert.equal(lotFiles().length, 2, "los dos lotes se sellaron; el 2.º sin el documento cambiado");
    await page.getByText(`5 originales movidos a ${PROCESADOS}`).waitFor();
    await page.getByText(/2 pendientes quedaron fuera/).waitFor();
  });

  it("un original que otro programa tiene abierto: se copia pero se queda donde estaba, el resto se mueve y el resultado avisa", async () => {
    const files = copies([0, 1, 2]);
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    const busy = files[1];
    const lock = await holdOpen(busy);
    try {
      await runAndWait();
      await heading("Unión terminada con avisos").waitFor();
      await page.getByText(`2 originales movidos a ${PROCESADOS}`).waitFor();
      await page.getByText(/1 original no se pudo mover y se quedó donde estaba/).waitFor();
      const list = page.getByRole("list", { name: "Originales que no se pudieron mover" });
      assert.match(await list.innerText(), new RegExp(`${path.basename(busy)}.*no se pudo retirar del origen`));
      await shot("88-original-en-uso-aviso");
    } finally {
      lock.release();
    }
    assert.ok(fs.existsSync(busy), "el original en uso sigue en su sitio");
    assert.equal(sha(busy), before.get(busy));
    assert.equal(sha(path.join(PROCESADOS, path.basename(busy))), before.get(busy), "se conserva la copia verificada");
    for (const f of [files[0], files[2]]) {
      assert.ok(!fs.existsSync(f), `${path.basename(f)} se movió`);
      assert.equal(sha(path.join(PROCESADOS, path.basename(f))), before.get(f));
    }
    assert.equal(lotFiles().length, 1, "el lote se selló igualmente");
  });

  it("nombres repetidos en carpetas distintas: «Procesados» los conserva con sufijo, sin pisar nada", async () => {
    const a = copies([0], () => "factura.pdf")[0];
    const b = copies([1], () => "factura.pdf")[0];
    const [ha, hb] = [sha(a), sha(b)];
    assert.notEqual(ha, hb);
    // Ya había uno de una corrida anterior con ese nombre: no se pisa.
    fs.mkdirSync(PROCESADOS, { recursive: true });
    await load([a, b]);
    fs.mkdirSync(PROCESADOS, { recursive: true });
    fs.writeFileSync(path.join(PROCESADOS, "factura.pdf"), "ANTERIOR");
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    await runAndWait();
    await page.getByText(`2 originales movidos a ${PROCESADOS}`).waitFor();
    assert.equal(fs.readFileSync(path.join(PROCESADOS, "factura.pdf"), "utf8"), "ANTERIOR", "no se pisó el existente");
    const moved = listDir(PROCESADOS).filter((f) => f !== "factura.pdf");
    assert.deepEqual(moved, ["factura (2).pdf", "factura (3).pdf"]);
    assert.deepEqual(new Set(moved.map((f) => sha(path.join(PROCESADOS, f)))), new Set([ha, hb]));
    assert.ok(!fs.existsSync(a) && !fs.existsSync(b));
  });

  it("carpeta de originales propia: se elige con el selector y se usa; «Usar la predeterminada» la quita", async () => {
    const files = copies([0, 1]);
    const custom = path.join(WORK, `mis-originales-${++seq}`);
    await load(files);
    await choose("Qué hacer con los originales", "Copiarlos a una carpeta");
    await stubDialogs({ open: custom });
    await page.getByRole("button", { name: /Carpeta de originales/ }).click();
    await page.getByRole("button", { name: `Carpeta de originales: ${custom}` }).waitFor();
    await page.getByRole("button", { name: "Usar la carpeta predeterminada" }).click();
    await page.getByRole("button", { name: /Carpeta de originales: Procesados/ }).waitFor();
    await page.getByRole("button", { name: /Carpeta de originales/ }).click();
    await page.getByRole("button", { name: `Carpeta de originales: ${custom}` }).waitFor();
    await runAndWait();
    await page.getByText(`2 originales copiados a ${custom}`).waitFor();
    assert.deepEqual(listDir(custom), files.map((f) => path.basename(f)).sort());
    assert.ok(!fs.existsSync(PROCESADOS), "no usó la carpeta predeterminada");
  });

  it("cancelar a mitad no mueve ningún original, ni siquiera los de lotes ya sellados", async () => {
    const indices = corpus.slice(0, 13).map((_, i) => i);
    const files = copies(indices);
    const before = new Map(files.map((f) => [f, sha(f)]));
    await load(files);
    // Un documento por lote: muchos lotes, cada uno con su qpdf y sus marcadores; hay tiempo de cancelar a mitad.
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    await page.getByText(new RegExp(`Lote ${files.length} ·`)).waitFor();
    await joinButton().click();
    // Se espera a que haya al menos un lote sellado: sus originales tampoco deben moverse al cancelar.
    await waitFor(() => lotFiles().length >= 1, "el primer lote sellado", 60000);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await heading("Unión cancelada").waitFor({ timeout: 60000 });
    const sealedLots = lotFiles().length;
    assert.ok(sealedLots >= 1 && sealedLots < files.length, `la cancelación llegó a tiempo (${sealedLots} de ${files.length} lotes sellados)`);
    await page.getByText("Los originales no se tocaron.").waitFor();
    await shot("85-cancelado-originales-intactos");
    for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} intacto en su sitio`);
    assert.ok(!fs.existsSync(PROCESADOS), "no se creó «Procesados»");
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
  });
});

