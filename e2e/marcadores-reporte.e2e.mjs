// Lote B (spec §5.7, §8): marcadores por documento verificados con qpdf --json sobre el PDF resultante, y reporte CSV
// guardado desde la ventana real (diálogo de guardar simulado) y leído de disco. Facturas reales del corpus (copias).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, joinButton, page, pagesOf, qpdf, shot, stubDialogs, TEST_PASSWORD, useApp, waitFor, WORK, choose } from "./harness.mjs";
import { copies, corpus, heading, lotFiles, load, outline, parseCsv, PROCESADOS, runAndWait, sha, stem, variants } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
let seq = 0;

describe("marcadores por documento (spec §5.7, §8.3)", { skip }, () => {
  it("cada lote lleva un marcador por documento, con su nombre sin extensión y apuntando a su primera página", async () => {
    // Una factura real de dos páginas (la misma factura dos veces, hecha con qpdf) entre dos facturas reales.
    const [a, c] = copies([0, 2]);
    const dir = path.dirname(a);
    const two = path.join(dir, "factura_doble.pdf");
    qpdf("--empty", "--pages", corpus[1], "1", corpus[1], "1", "--", two);
    const docs = [a, two, c];
    const names = docs.map(stem).sort((x, y) => x.localeCompare(y, "es", { numeric: true }));
    await load(docs);
    assert.equal(await page.getByRole("switch", { name: /Añadir marcadores por documento/ }).isChecked(), true, "activada por defecto");
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const out = path.join(DEST, lotFiles()[0]);
    const marks = outline(out);
    // El orden de la lista es el natural; cada marcador apunta a la página donde empieza su documento.
    const ordered = names.map((n) => docs.find((d) => stem(d) === n));
    let start = 1;
    const expected = ordered.map((d) => {
      const m = { title: stem(d), page: start };
      start += pagesOf(d);
      return m;
    });
    assert.deepEqual(marks, expected);
    assert.equal(marks.length, 3, "un marcador por documento");
    assert.equal(pagesOf(out), start - 1);
    assert.equal(pagesOf(two), 2, "la factura doble tiene dos páginas");
    const at = ordered.indexOf(two);
    if (at < ordered.length - 1) assert.equal(expected[at + 1].page, expected[at].page + 2, "el siguiente marcador salta sus dos páginas");
    assert.doesNotThrow(() => qpdf("--check", out));
  });

  it("varios lotes: cada lote tiene solo los marcadores de sus documentos, con páginas relativas al lote", async () => {
    const files = copies([0, 1, 2, 3, 4]);
    await load(files);
    await page.getByLabel("Máx. páginas por lote").fill("2");
    await page.getByText(/Lote 3 ·/).waitFor();
    await runAndWait();
    const lots = lotFiles();
    assert.equal(lots.length, 3);
    const all = lots.flatMap((f) => outline(path.join(DEST, f)));
    assert.deepEqual(all.map((m) => m.title).sort(), files.map(stem).sort());
    for (const f of lots) {
      const marks = outline(path.join(DEST, f));
      assert.equal(marks[0].page, 1, "el primer marcador de cada lote va a su primera página");
      assert.ok(marks.every((m) => m.page <= pagesOf(path.join(DEST, f))));
    }
    await shot("86-lotes-con-marcadores");
  });

  it("con la casilla desmarcada el lote no lleva marcadores", async () => {
    const files = copies([0, 1]);
    await load(files);
    await page.getByRole("switch", { name: /Añadir marcadores por documento/ }).uncheck();
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.deepEqual(outline(path.join(DEST, lotFiles()[0])), []);
  });
});

describe("reporte CSV (spec §5.7, §8.2)", { skip }, () => {
  it("una fila por documento con lote, páginas, estado y destino del original; pendientes sin ruta ni contraseña", async () => {
    const files = copies([0, 1, 2, 3]);
    const { locked, broken } = variants();
    const hashes = new Map(files.map((f) => [f, sha(f)]));
    const pageCount = new Map(files.map((f) => [f, pagesOf(f)])); // antes de mover: luego ya no están
    await load([...files, locked, broken]);
    await page.getByLabel("Máx. páginas por lote").fill("2");
    await choose("Qué hacer con los originales", "Moverlos a una carpeta");
    await runAndWait();
    await heading("Unión terminada con avisos").waitFor();

    const csvPath = path.join(WORK, `reporte-lote-b-${seq}.csv`);
    await stubDialogs({ save: csvPath });
    await page.getByRole("button", { name: "Reporte" }).click();
    await waitFor(() => fs.existsSync(csvPath) && fs.statSync(csvPath).size > 0, "el CSV del reporte, ya escrito");
    const rows = parseCsv(csvPath);
    const [header, ...body] = rows;
    assert.deepEqual(header, [
      "lote", "archivo_salida", "orden_en_lote", "orden_original", "documento", "ruta_original", "paginas",
      "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "sha256", "estado", "nota", "destino_original",
    ]);
    assert.ok(rows.every((r) => r.length === header.length), "todas las filas tienen todas las columnas");
    const col = (r, name) => r[header.indexOf(name)];
    const docRows = body.filter((r) => col(r, "estado") === "Sellado");
    const pending = body.filter((r) => col(r, "estado") === "Pendiente");
    assert.equal(docRows.length, 4, "una fila por documento unido");
    assert.equal(pending.length, 2, "una fila por pendiente");

    // Cada documento: su lote sellado existe, su rango de páginas es el real y su original está donde dice.
    const lots = lotFiles();
    assert.equal(lots.length, 2);
    for (const r of docRows) {
      const f = files.find((x) => path.basename(x) === col(r, "documento"));
      assert.ok(f, `documento del corpus: ${col(r, "documento")}`);
      assert.equal(col(r, "ruta_original"), f);
      assert.ok(lots.includes(col(r, "archivo_salida")), `archivo de salida real: ${col(r, "archivo_salida")}`);
      assert.equal(Number(col(r, "paginas")), pageCount.get(f));
      assert.equal(Number(col(r, "pagina_fin_en_lote")) - Number(col(r, "pagina_inicio_en_lote")) + 1, pageCount.get(f));
      assert.ok(Number(col(r, "pagina_fin_en_lote")) <= pagesOf(path.join(DEST, col(r, "archivo_salida"))), "el rango cabe en el lote real");
      assert.equal(col(r, "sha256"), "", "sin «Verificar duplicados» no hay huella");
      assert.equal(Number(col(r, "peso_bytes")), fs.statSync(path.join(PROCESADOS, path.basename(f))).size);
      const target = col(r, "destino_original");
      assert.equal(target, path.join(PROCESADOS, path.basename(f)), "destino del original movido");
      assert.equal(sha(target), hashes.get(f));
      assert.equal(col(r, "nota"), "");
    }
    // Orden dentro del lote y global.
    assert.deepEqual(docRows.map((r) => Number(col(r, "orden_original"))), [1, 2, 3, 4]);
    assert.deepEqual(docRows.map((r) => Number(col(r, "orden_en_lote"))), [1, 2, 1, 2]);
    // Pendientes: nombre y motivo, sin ruta; el reporte no contiene ninguna contraseña.
    assert.deepEqual(pending.map((r) => col(r, "documento")).sort(), ["factura_cortada.pdf", "factura_protegida.pdf"]);
    for (const r of pending) {
      assert.equal(col(r, "ruta_original"), "");
      assert.equal(col(r, "destino_original"), "");
      assert.match(col(r, "nota"), /: no se unió$/);
    }
    assert.ok(!fs.readFileSync(csvPath, "utf8").includes(TEST_PASSWORD), "sin contraseñas");
    await shot("87-reporte-guardado");
  });
});
