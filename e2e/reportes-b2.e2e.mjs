// Lote B2 (spec §5.7, §8): reportes automáticos en disco (Reporte_, Pendientes_, Resumen_), sha256, metadatos del lote,
// marcadores anidados y hoja índice, todo sobre la ventana real y con facturas REALES del corpus (siempre copias).
// Se verifica con qpdf --json / --show-npages sobre los PDFs resultantes y leyendo los CSV de disco.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, listDir, page, pagesOf, QPDF, qpdf, shot, stubDialogs, TEST_PASSWORD, useApp, waitFor, WORK } from "./harness.mjs";
import { copies, corpus, heading, load, lotFiles, parseCsv, runAndWait, sha, stem, variants } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const HEADER = [
  "lote", "archivo_salida", "orden_en_lote", "orden_original", "documento", "ruta_original", "paginas",
  "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "sha256", "estado", "nota", "destino_original",
];
const csvs = (prefix) => listDir(DEST).filter((f) => f.startsWith(prefix) && f.endsWith(".csv"));
const csvPaths = () => listDir(DEST).filter((f) => f.endsWith(".csv")).map((f) => path.join(DEST, f));
const colOf = (header) => (r, name) => r[header.indexOf(name)];
const json = (file, key) => JSON.parse(qpdf("--json=2", `--json-key=${key}`, file));

/** Propiedades (Info) del PDF según qpdf --json. */
function info(file) {
  const q = JSON.parse(qpdf("--json=2", "--json-key=qpdf", file)).qpdf[1];
  const ref = q.trailer.value["/Info"];
  const value = ref ? q[`obj:${ref}`].value : {};
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === "string" ? v.replace(/^u:/, "") : v]));
}

/** Marcadores de primer nivel con sus hijos: [{ title, page, kids }]. */
function tree(file) {
  const walk = (o) => ({ title: o.title, page: o.destpageposfrom1, kids: (o.kids ?? []).map(walk) });
  return json(file, "outlines").outlines.map(walk);
}

/** Copia de `file` a la que se le añade un marcador «Capítulo» con un hijo «Sección» (ambos en la página 1). */
function withOutline(file, chapter, section) {
  const dir = path.dirname(file);
  const q = JSON.parse(qpdf("--json=2", "--json-key=qpdf", file)).qpdf;
  const root = q[1].trailer.value["/Root"];
  const first = json(file, "pages").pages[0].object;
  const maxId = q[0].maxobjectid;
  const id = (n) => `${maxId + n} 0 R`;
  const catalog = { ...q[1][`obj:${root}`].value, "/Outlines": id(1) };
  const update = {
    version: 2,
    qpdf: [
      { jsonversion: 2, pushedinheritedpageresources: false, calledgetallpages: false },
      {
        [`obj:${root}`]: { value: catalog },
        [`obj:${id(1)}`]: { value: { "/Type": "/Outlines", "/First": id(2), "/Last": id(2), "/Count": 2 } },
        [`obj:${id(2)}`]: { value: { "/Title": `u:${chapter}`, "/Parent": id(1), "/Dest": [first, "/Fit"], "/First": id(3), "/Last": id(3), "/Count": 1 } },
        [`obj:${id(3)}`]: { value: { "/Title": `u:${section}`, "/Parent": id(2), "/Dest": [first, "/Fit"] } },
      },
    ],
  };
  const upd = path.join(dir, `${stem(file)}.update.json`);
  fs.writeFileSync(upd, JSON.stringify(update));
  const out = path.join(dir, "con-marcadores.tmp.pdf");
  qpdf(file, `--update-from-json=${upd}`, out);
  fs.copyFileSync(out, file);
  fs.rmSync(out);
  fs.rmSync(upd);
  return file;
}

/** Texto crudo del flujo de contenido de la página `n` (desde 1), ya descomprimido por qpdf. */
function pageStream(file, n) {
  const contents = json(file, "pages").pages[n - 1].contents[0];
  return execFileSync(QPDF, [`--show-object=${contents.split(" ")[0]}`, "--filtered-stream-data", file], { maxBuffer: 1 << 26 }).toString("latin1");
}
const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);

describe("reportes automáticos en el destino (spec §8.1, §8.2, §8.4)", { skip }, () => {
  it("Reporte_ y Pendientes_: BOM, cabecera exacta, una fila por documento, rangos reales, causas y sin contraseñas", async () => {
    const files = copies([0, 1, 2, 3]);
    const { locked, broken } = variants();
    await load([...files, locked, broken]);
    await page.getByLabel("Máx. páginas por lote").fill("2");
    await runAndWait();
    await heading("Unión terminada con avisos").waitFor();
    await heading("Unión terminada con avisos").scrollIntoViewIfNeeded();
    await shot("90-reportes-automaticos-aviso");
    const reports = csvs("Reporte_");
    const pendings = csvs("Pendientes_");
    assert.equal(reports.length, 1, "un Reporte_ en el destino");
    assert.equal(pendings.length, 1, "un Pendientes_ en el destino");
    assert.match(reports[0], /^Reporte_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}(-\d{2})?\.csv$/);
    assert.equal(csvs("Resumen_").length, 0, "sin la casilla no hay resumen");
    // El resumen final dice dónde quedaron.
    await page.getByText(new RegExp(`Reportes guardados en .*${reports[0].replace(".", "\\.")}`)).waitFor();

    const [header, ...body] = parseCsv(path.join(DEST, reports[0]));
    assert.deepEqual(header, HEADER);
    assert.ok(body.every((r) => r.length === HEADER.length));
    const col = colOf(header);
    const docs = body.filter((r) => col(r, "estado") === "Sellado");
    assert.equal(docs.length, 4, "una fila por documento unido");
    const lots = lotFiles();
    for (const r of docs) {
      const f = files.find((x) => path.basename(x) === col(r, "documento"));
      assert.ok(f, col(r, "documento"));
      assert.equal(col(r, "ruta_original"), f);
      const lot = path.join(DEST, col(r, "archivo_salida"));
      assert.ok(lots.includes(col(r, "archivo_salida")));
      assert.equal(Number(col(r, "paginas")), pagesOf(f));
      // El rango del CSV es el que dicen los marcadores reales del PDF resultante.
      const mark = tree(lot).find((m) => m.title === stem(f));
      assert.equal(Number(col(r, "pagina_inicio_en_lote")), mark.page, "inicio igual al marcador real");
      assert.equal(Number(col(r, "pagina_fin_en_lote")) - mark.page + 1, pagesOf(f));
      assert.equal(col(r, "sha256"), "", "sin «Verificar duplicados» la huella queda vacía");
    }
    const pend = body.filter((r) => col(r, "estado") === "Pendiente");
    assert.deepEqual(pend.map((r) => col(r, "documento")).sort(), ["factura_cortada.pdf", "factura_protegida.pdf"]);
    for (const r of pend) assert.equal(col(r, "ruta_original"), "");

    const [ph, ...pb] = parseCsv(path.join(DEST, pendings[0]));
    assert.deepEqual(ph, ["documento", "ruta", "causa", "detalle"]);
    assert.equal(pb.length, 2);
    const byName = Object.fromEntries(pb.map((r) => [r[0], r]));
    assert.equal(byName["factura_protegida.pdf"][1], locked);
    assert.equal(byName["factura_protegida.pdf"][2], "Necesita contraseña");
    assert.equal(byName["factura_cortada.pdf"][1], broken);
    assert.equal(byName["factura_cortada.pdf"][2], "Dañado");
    assert.ok(pb.every((r) => r[3].length > 10), "cada causa trae su detalle");
    for (const f of csvPaths()) assert.ok(!fs.readFileSync(f, "utf8").includes(TEST_PASSWORD), `${path.basename(f)} sin contraseñas`);
  });

  it("el botón «Reporte» (Guardar como) entrega el mismo contenido que el Reporte_ automático", async () => {
    const files = copies([0, 1, 2]);
    await load(files);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const auto = path.join(DEST, csvs("Reporte_")[0]);
    const manual = path.join(WORK, "reporte-manual.csv");
    await stubDialogs({ save: manual });
    await page.getByRole("button", { name: "Reporte" }).click();
    await waitFor(() => fs.existsSync(manual) && fs.statSync(manual).size > 0, "el CSV manual, ya escrito");
    assert.equal(fs.readFileSync(manual, "utf8"), fs.readFileSync(auto, "utf8"), "mismo CSV, byte a byte");
  });

  it("con «Verificar duplicados» activo el reporte lleva el sha256 real de cada documento", async () => {
    const files = copies([0, 1, 2]);
    const hashes = new Map(files.map((f) => [path.basename(f), sha(f)]));
    await load(files);
    await page.getByRole("checkbox", { name: /Verificar duplicados/ }).check();
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const [header, ...body] = parseCsv(path.join(DEST, csvs("Reporte_")[0]));
    const col = colOf(header);
    assert.equal(body.length, 3);
    for (const r of body) assert.equal(col(r, "sha256"), hashes.get(col(r, "documento")), col(r, "documento"));
  });

  it("«Guardar también un resumen» escribe Resumen_ con los totales, las reglas y la versión; sin ella no existe", async () => {
    const files = copies([0, 1, 2, 3]);
    await load(files);
    const box = page.getByRole("checkbox", { name: /Guardar también un resumen/ });
    assert.equal(await box.isChecked(), false, "desactivada por defecto");
    await page.getByLabel("Máx. páginas por lote").fill("2");
    await box.check();
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const summary = csvs("Resumen_");
    assert.equal(summary.length, 1);
    const rows = parseCsv(path.join(DEST, summary[0]));
    assert.deepEqual(rows[0], ["campo", "valor"]);
    const get = (k) => rows.find((r) => r[0] === k)?.[1];
    const total = files.reduce((n, f) => n + pagesOf(f), 0);
    assert.equal(get("lotes_sellados"), String(lotFiles().length));
    assert.equal(get("documentos_unidos"), "4");
    assert.equal(get("paginas_unidas"), String(total));
    assert.equal(get("limite_paginas"), "2");
    assert.equal(get("verificar_duplicados"), "no");
    assert.equal(get("hoja_indice"), "no");
    const version = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "src-tauri", "tauri.conf.json"), "utf8")).version;
    assert.equal(get("version_app"), version, "la versión viene de la app");
    assert.ok(Number(get("tiempo_segundos").replace(",", ".")) >= 0);
    await shot("91-resumen-de-la-corrida");
    // Sin la casilla (corrida siguiente) no se escribe.
    await load(copies([0, 1]));
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.equal(csvs("Resumen_").length, 0);
  });

  it("un reporte que no se puede escribir solo avisa: los lotes quedan sellados", async () => {
    const files = copies([0, 1, 2]);
    await load(files, { layout: "subfolder" });
    // Se niega «crear archivos» solo en la raíz del destino: los lotes van a su subcarpeta, el reporte no puede.
    const user = process.env.USERNAME ?? "";
    assert.ok(user, "USERNAME definido");
    fs.mkdirSync(DEST, { recursive: true });
    execFileSync("icacls", [DEST, "/deny", `${user}:(WD)`], { stdio: "ignore" });
    try {
      await runAndWait();
      await heading("Unión terminada con avisos").waitFor();
      await page.getByText(/Reporte automático: /).first().waitFor();
      await shot("92-reporte-no-escrito-aviso");
      assert.equal(csvs("Reporte_").length, 0, "el reporte no se pudo escribir");
      const sub = listDir(DEST).find((d) => fs.statSync(path.join(DEST, d)).isDirectory());
      assert.ok(sub, "la subcarpeta del lote existe");
      assert.equal(listDir(path.join(DEST, sub)).filter((f) => f.endsWith(".pdf")).length, 1, "el lote quedó sellado");
      // El botón «Reporte» sigue ahí para guardarlo a mano.
      assert.equal(await page.getByRole("button", { name: "Reporte" }).isVisible(), true);
    } finally {
      execFileSync("icacls", [DEST, "/remove:d", user], { stdio: "ignore" });
    }
  });
});

describe("metadatos, marcadores anidados y hoja índice (spec §5.7, §8.3)", { skip }, () => {
  it("«Añadir nombre del lote y fecha como metadatos»: ValiLote y ValiFecha en el PDF; sin la casilla no hay", async () => {
    await load(copies([0, 1]));
    const box = page.getByRole("checkbox", { name: /Añadir nombre del lote y fecha como metadatos/ });
    assert.equal(await box.isChecked(), false, "desactivada por defecto");
    await box.check();
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const out = path.join(DEST, lotFiles()[0]);
    const meta = info(out);
    assert.equal(meta["/ValiLote"], stem(out));
    assert.match(meta["/ValiFecha"], /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(meta["/ValiFecha"], new Date().toLocaleDateString("sv-SE"), "la fecha de hoy");
    assert.doesNotThrow(() => qpdf("--check", out));
    await load(copies([0, 1]));
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    assert.equal(info(path.join(DEST, lotFiles()[0]))["/ValiLote"], undefined, "sin la casilla no hay metadatos");
  });

  it("los marcadores propios de cada factura quedan anidados bajo el de su documento", async () => {
    const [a, b] = copies([0, 1]);
    withOutline(a, "Capítulo único", "Sección 1.1");
    const pagesA = pagesOf(a);
    await load([a, b]);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const out = path.join(DEST, lotFiles()[0]);
    const t = tree(out);
    assert.deepEqual(t.map((m) => [m.title, m.page]), [[stem(a), 1], [stem(b), pagesA + 1]]);
    assert.deepEqual(t[0].kids.map((k) => [k.title, k.page]), [["Capítulo único", 1]]);
    assert.deepEqual(t[0].kids[0].kids.map((k) => [k.title, k.page]), [["Sección 1.1", 1]]);
    assert.deepEqual(t[1].kids, []);
    assert.doesNotThrow(() => qpdf("--check", out));
  });

  it("«Añadir hoja índice»: la página 1 es el índice, los marcadores y el reporte cuentan con ella y {paginas} no", async () => {
    const files = copies([0, 1, 2]);
    withOutline(files[0], "Capítulo único", "Sección 1.1");
    const content = files.reduce((n, f) => n + pagesOf(f), 0);
    await load(files);
    const box = page.getByRole("checkbox", { name: /Añadir hoja índice al inicio de cada lote/ });
    assert.equal(await box.isChecked(), false, "desactivada por defecto");
    await box.check();
    await shot("93-opciones-hoja-indice");
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const lot = lotFiles()[0];
    const out = path.join(DEST, lot);
    assert.equal(pagesOf(out), content + 1, "una página más: la hoja índice");
    assert.match(lot, new RegExp(`_p${content}\\.pdf$`), "{paginas} cuenta solo el contenido");
    const text = pageStream(out, 1);
    assert.ok(text.includes(`(${esc(stem(out))})`), "el título es el nombre del lote");
    const t = tree(out);
    assert.deepEqual(t.map((m) => m.title), files.map(stem));
    let start = 2;
    for (const [i, f] of files.entries()) {
      assert.equal(t[i].page, start, `${stem(f)} empieza en la página ${start}`);
      assert.ok(text.includes(`(${esc(stem(f))})`), `el índice nombra ${stem(f)}`);
      assert.ok(text.includes(`(${start})`), `el índice indica la página ${start}`);
      start += pagesOf(f);
    }
    assert.deepEqual(t[0].kids[0].kids.map((k) => k.page), [2], "los marcadores propios también se desplazan");
    assert.ok(!pageStream(out, 2).includes(`(${esc(stem(out))})`), "la página 2 ya es contenido de la primera factura");
    assert.doesNotThrow(() => qpdf("--check", out));
    // El reporte automático da las páginas del PDF real y avisa en la nota.
    const [header, ...body] = parseCsv(path.join(DEST, csvs("Reporte_")[0]));
    const col = colOf(header);
    assert.deepEqual(body.map((r) => Number(col(r, "pagina_inicio_en_lote"))), t.map((m) => m.page));
    assert.ok(body.every((r) => col(r, "nota").includes("lleva hoja índice")));
    assert.equal(Number(col(body.at(-1), "pagina_fin_en_lote")), pagesOf(out));
    await heading("Todo unido correctamente").scrollIntoViewIfNeeded();
    await shot("94-lote-con-hoja-indice");
  });
});
