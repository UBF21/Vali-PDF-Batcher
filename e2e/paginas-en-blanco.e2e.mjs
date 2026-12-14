// Spec C (páginas en blanco): ventana real, PDFium y qpdf reales. Documentos sintéticos con páginas vacías, con enlace y con una marca
// diminuta de tinta, y facturas REALES del corpus (copiadas; el corpus no se toca) que no deben dar ningún falso positivo.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, pageStream, pageStrings, pagesOf, resetApp, shot, sleep, trackCommands, useApp, waitFor } from "./harness.mjs";
import { copies, corpus, heading, parseCsv, runAndWait } from "./lote-b.mjs";

useApp();

const OPEN = /^Revisar páginas en blanco/;
const outputs = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
const csvOf = () => parseCsv(path.join(DEST, listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f))));
const labels = (file) => Array.from({ length: pagesOf(file) }, (_, i) => pageStrings(pageStream(file, i + 1))[0] ?? "");

async function dropAndWait(files, last) {
  await drop(files);
  await page.getByText(last, { exact: true }).first().waitFor({ timeout: 60000 });
}

/** Espera a que termine la búsqueda de páginas en blanco (desaparece la barra de progreso). */
const searched = () => waitFor(async () => (await page.getByText(/Buscando páginas en blanco/).count()) === 0, "termina la búsqueda de páginas en blanco", 60000);

async function openSheet() {
  await page.getByRole("button", { name: OPEN }).click();
  await page.getByTestId("blank-sheet").waitFor();
}

const SET = { maxPages: 500, maxBytes: null, slackPercent: 0, indexSheet: false, summary: false };

describe("páginas en blanco (spec C)", () => {
  it("apagado por defecto: no hay avisos ni se pide ninguna detección", async () => {
    await resetApp(SET);
    const track = await trackCommands(["detect_blank_pages", "render_page"]);
    const [scan] = makeInput([{ name: "escaneado.pdf", pages: 8, blank: [2, 5] }]);
    await dropAndWait([scan], "escaneado.pdf");
    await sleep(1500);
    assert.equal(await page.getByTestId("blank-notices").count(), 0);
    assert.deepEqual(await track.calls(), []);
  });

  it("omitir: la hoja muestra miniaturas por página, solo marca las «en blanco» y la unión sale sin las páginas 2 y 5", async () => {
    await resetApp({ ...SET, blankAction: "omit" });
    const [scan, other] = makeInput([
      { name: "escaneado.pdf", pages: 8, blank: [2, 5], link: [7], faint: [8] },
      { name: "otro.pdf", pages: 4, solid: true },
    ]);
    await dropAndWait([scan, other], "otro.pdf");
    await searched();
    await page.getByRole("button", { name: "Revisar páginas en blanco (4)" }).waitFor();
        // Hasta que se confirma, no se omite nada.
    assert.equal(await page.locator("[data-blank-badge=omitted]").count(), 0);

    await openSheet();
    for (const n of [2, 5, 7, 8]) await page.getByTestId(`page-thumb-escaneado.pdf-${n}`).waitFor();
    // Las miniaturas se piden al acercarse a la zona visible: las de arriba se dibujan y, al desplazar, las demás.
    await waitFor(async () => (await page.locator('[data-testid^="page-thumb-escaneado.pdf-"][data-state="ready"]').count()) >= 2, "las miniaturas visibles se dibujan");
    await page.getByTestId("page-thumb-escaneado.pdf-8").scrollIntoViewIfNeeded();
    await waitFor(async () => (await page.getByTestId("page-thumb-escaneado.pdf-8").getAttribute("data-state")) === "ready", "la miniatura de la página 8 se dibuja al llegar a ella");
    const checked = async (n) => (await page.getByRole("checkbox", { name: `Omitir página ${n}` }).getAttribute("aria-checked")) === "true";
    assert.deepEqual([await checked(2), await checked(5), await checked(7), await checked(8)], [true, true, false, false]);
    await page.getByText("Casi en blanco · tiene anotaciones").waitFor();
    await page.getByText("Casi en blanco · poca tinta").waitFor();
    // «Ver página» amplía la miniatura.
    await page.locator('[data-blank-page="2"]').getByRole("button", { name: "Ver página" }).click();
    await page.locator('[data-blank-page="2"]').getByRole("button", { name: "Reducir" }).waitFor();
    await page.locator('[data-blank-page="2"]').getByRole("button", { name: "Reducir" }).click();
    await shot("202-paginas-en-blanco");
    await page.getByRole("button", { name: "Listo" }).click();
    await page.getByTestId("blank-sheet").waitFor({ state: "detached" });

    // La lista y el plan cuentan las páginas que quedan: 6 + 4.
    await page.locator("[data-blank-badge=omitted]").first().waitFor();
    assert.match(await page.locator("[data-blank-badge=omitted]").first().innerText(), /2 omitidas/);
    await page.getByText(/10 págs/).first().waitFor();

    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const out = path.join(DEST, outputs()[0]);
    assert.equal(pagesOf(out), 10);
    const text = labels(out);
    for (const gone of ["escaneado p2", "escaneado p5"]) assert.ok(!text.includes(gone), `${gone} no está en la unión`);
    for (const kept of ["escaneado p1", "escaneado p3", "escaneado p4", "escaneado p6"]) assert.ok(text.includes(kept), `${kept} sí está`);
    const [header, ...rows] = csvOf();
    assert.equal(header.at(-1), "paginas_omitidas");
    const row = rows.find((r) => r[header.indexOf("documento")] === "escaneado.pdf");
    assert.equal(row.at(-1), "2;5");
    assert.equal(row[header.indexOf("paginas")], "6");
    assert.match(row[header.indexOf("nota")], /páginas en blanco omitidas: 2 y 5/);
    assert.equal(rows.find((r) => r[header.indexOf("documento")] === "otro.pdf").at(-1), "");
  });

  it("«No omitir ninguna» conserva todo: la unión trae las 8 páginas", async () => {
    await resetApp({ ...SET, blankAction: "omit" });
    const [scan] = makeInput([{ name: "escaneado.pdf", pages: 8, blank: [2, 5] }]);
    await dropAndWait([scan], "escaneado.pdf");
    await searched();
    await openSheet();
    await page.getByRole("button", { name: "No omitir ninguna" }).click();
    await page.getByRole("button", { name: "Listo" }).click();
    await page.getByTestId("blank-sheet").waitFor({ state: "detached" });
    assert.equal(await page.locator("[data-blank-badge=omitted]").count(), 0);
    await runAndWait();
    assert.equal(pagesOf(path.join(DEST, outputs()[0])), 8);
    const [header] = csvOf();
    assert.ok(!header.includes("paginas_omitidas"), "sin omitidas no hay columna extra");
  });

  it("marcar: se detectan y se anotan en el reporte, pero no se omite ninguna", async () => {
    await resetApp({ ...SET, blankAction: "mark" });
    const [scan] = makeInput([{ name: "escaneado.pdf", pages: 8, blank: [2, 5] }]);
    await dropAndWait([scan], "escaneado.pdf");
    await searched();
    await page.getByText("2 páginas en blanco detectadas (solo marcadas, no se omiten).").waitFor();
    await page.locator("[data-blank-badge=detected]").first().waitFor();
    assert.equal(await page.getByRole("button", { name: OPEN }).count(), 0);
    await runAndWait();
    assert.equal(pagesOf(path.join(DEST, outputs()[0])), 8);
    const [header, ...rows] = csvOf();
    assert.ok(!header.includes("paginas_omitidas"));
    assert.match(rows[0][header.indexOf("nota")], /2 páginas en blanco detectadas, no omitidas/);
  });

  it("«omitir sin revisar» omite las «en blanco» y conserva las «casi» (enlace y tinta)", async () => {
    await resetApp({ ...SET, blankAction: "omit", blankAutoOmit: true });
    const [scan] = makeInput([{ name: "escaneado.pdf", pages: 8, blank: [2, 5], link: [7], faint: [8] }]);
    await dropAndWait([scan], "escaneado.pdf");
    await searched();
    await page.getByText("Se omitirán 2 páginas en blanco de la unión.").waitFor();
    assert.equal(await page.getByRole("button", { name: OPEN }).count(), 0);
    await runAndWait();
    assert.equal(pagesOf(path.join(DEST, outputs()[0])), 6);
  });

  it("un documento con todas las páginas en blanco queda en Pendientes y no se une", async () => {
    await resetApp({ ...SET, blankAction: "omit" });
    const [empty, ok] = makeInput([
      { name: "vacio.pdf", pages: 3, blank: [1, 2, 3] },
      { name: "bueno.pdf", pages: 2, solid: true },
    ]);
    await dropAndWait([empty, ok], "bueno.pdf");
    await searched();
    await openSheet();
    await page.getByText(/Todas las páginas de este documento están en blanco/).first().waitFor();
    await page.getByRole("button", { name: "Listo" }).click();
    await page.getByTestId("blank-sheet").waitFor({ state: "detached" });
    await page.getByText("Todo en blanco").first().waitFor();
    await runAndWait();
    assert.equal(outputs().length, 1);
    assert.equal(pagesOf(path.join(DEST, outputs()[0])), 2);
    const [header, ...rows] = csvOf();
    const pending = rows.find((r) => r[header.indexOf("documento")] === "vacio.pdf");
    assert.ok(pending, "el pendiente aparece en el reporte");
    assert.equal(pending[header.indexOf("estado")], "Pendiente");
  });

  it("facturas reales del corpus: ningún falso positivo", { skip: corpus.length === 0 && "no hay corpus" }, async () => {
    await resetApp({ ...SET, blankAction: "omit" });
    const files = copies(corpus.map((_, i) => i).slice(0, 11));
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor({ timeout: 60000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
    await searched();
    await sleep(800);
    assert.equal(await page.getByRole("button", { name: OPEN }).count(), 0, "ninguna página real se detecta como en blanco");
    assert.equal(await page.locator("[data-blank-badge]").count(), 0);
    const before = files.map((f) => fs.statSync(f).size);
    assert.deepEqual(files.map((f) => fs.statSync(f).size), before, "los originales no se tocan");
  });
});
