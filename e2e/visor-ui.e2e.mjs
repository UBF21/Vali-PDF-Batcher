// Visor ampliado nuevo (DocPreview + pestañas de detalle) con facturas reales: zoom, navegación con teclado, pestañas
// General · Seguridad · Lote con datos reales, insignia «Duplicado», desbloqueo inline de un protegido real y «Quitar del lote».
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, WORK, TEST_PASSWORD, corpusPdfs, drop, joinButton, listDir, page, qpdf, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { names, radio, waitThumb } from "./miniaturas-comun.mjs";

useApp();

const corpus = corpusPdfs();
const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const dialog = () => page.getByRole("dialog");
const zoomText = () => dialog().locator("span.tabular-nums", { hasText: /%$/ }).first().innerText();
const counter = () => dialog().getByText(/^\d+ de \d+$/).innerText();

/** Carpeta con 3 facturas, un duplicado exacto de la primera (otro nombre) y una factura real cifrada. */
function makeSet() {
  const dir = path.join(WORK, "visor");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const copy = (src, name) => {
    const t = path.join(dir, name);
    fs.copyFileSync(src, t);
    return t;
  };
  const a = copy(corpus[0], "a_factura.pdf");
  const b = copy(corpus[1], "b_factura.pdf");
  const c = copy(corpus[2], "c_factura.pdf");
  const dup = copy(corpus[0], "d_duplicada.pdf");
  const plain = copy(corpus[3], "tmp.pdf");
  const locked = path.join(dir, "e_protegida.pdf");
  qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
  fs.rmSync(plain);
  return { files: [a, b, c, dup, locked], locked, dup };
}

describe("visor ampliado", { skip }, () => {
  it("zoom, navegación con ←/→, pestañas con datos reales, Lote y badge Duplicado", async () => {
    await resetApp({ view: "thumbs", checkDuplicates: true });
    const { files } = makeSet();
    const [a, b, c, d, e] = names(files);
    await drop(files);
    for (const n of [a, b, c, d]) await waitThumb(n);
    await page.getByRole("button", { name: `Ampliar miniatura de ${b}` }).click();
    await dialog().waitFor();
    await dialog().locator("img").first().waitFor();
    assert.equal(await counter(), "3 de 5", "el «N de M» está en la barra inferior (el protegido, pendiente, va primero)");
    await shot("250-visor-abierto");

    // Zoom: acercar, alejar y ajustar.
    assert.equal(await zoomText(), "100 %");
    await dialog().getByRole("button", { name: "Acercar" }).click();
    assert.equal(await zoomText(), "150 %");
    await dialog().getByRole("button", { name: "Acercar" }).click();
    assert.equal(await zoomText(), "200 %");
    await shot("251-visor-zoom-200");
    await dialog().getByRole("button", { name: "Ajustar al visor" }).click();
    assert.equal(await zoomText(), "100 %");
    await dialog().getByRole("button", { name: "Alejar" }).click();
    assert.equal(await zoomText(), "75 %");
    await page.keyboard.press("0");
    assert.equal(await zoomText(), "100 %");

    // Flechas: siguiente y anterior; en el primero no hay anterior.
    await page.keyboard.press("ArrowRight");
    await page.getByRole("dialog", { name: c }).waitFor();
    assert.equal(await counter(), "4 de 5");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.getByRole("dialog", { name: a }).waitFor();
    assert.equal(await counter(), "2 de 5");
    await page.keyboard.press("ArrowLeft");
    await page.getByRole("dialog", { name: e }).waitFor();
    assert.equal(await dialog().getByRole("button", { name: "Documento anterior" }).isDisabled(), true, "en el primero no hay anterior");
    await page.keyboard.press("ArrowRight");
    await page.getByRole("dialog", { name: a }).waitFor();

    // Detalles con pestañas: General (datos reales), Seguridad, Lote.
    const toggle = dialog().getByRole("button", { name: "Detalles", exact: true });
    await toggle.click();
    const region = page.getByRole("region", { name: `Detalles de ${a}` });
    await region.waitFor();
    await waitFor(async () => !(await region.getByText("Leyendo detalles…").count()), "terminó de leer");
    const size = fs.statSync(files[0]).size;
    assert.ok((await region.innerText()).includes("Bytes"), "fila «Bytes»");
    assert.ok((await region.textContent()).replace(/\./g, "").includes(`${size} bytes`), `bytes reales (${size})`);
    await region.getByRole("tab", { name: "Seguridad" }).click();
    await region.getByText("No hace falta").waitFor();
    await shot("252-visor-pestana-seguridad");
    await region.getByRole("tab", { name: "Lote" }).click();
    await region.getByText("Lote 1", { exact: true }).waitFor();
    assert.match((await region.innerText()).replace(/\s+/g, " "), /Orden en el lote 1 de 4/, "la primera factura es la 1 del lote (el protegido queda fuera)");
    await shot("253-visor-pestana-lote");
    await region.getByRole("tab", { name: "General" }).click();
    await region.getByText("Versión de PDF").waitFor();
    // La ruta completa va en un tooltip de shadcn (el texto se parte en dos spans): el tramo es enfocable y muestra la ruta al enfocarlo.
    const pathEl = region.locator(`dd [data-full-path$="${a}"]`).first();
    assert.ok((await pathEl.count()) >= 1, "la ruta completa está en el tramo de la fila");
    assert.equal(await pathEl.getAttribute("title"), null, "sin tooltip nativo (title)");
    await pathEl.focus();
    assert.ok((await page.getByRole("tooltip").first().innerText()).trim().endsWith(a), "el tooltip muestra la ruta completa al enfocar con el teclado");
    await pathEl.evaluate((e) => e.blur());

    // Badge Duplicado en el documento repetido. (El primer Esc puede ser para un tooltip abierto: se repite hasta cerrar el visor.)
    await waitFor(async () => {
      await page.keyboard.press("Escape");
      return (await dialog().count()) === 0;
    }, "el visor se cierra con Esc", 8000);
    await page.getByRole("button", { name: `Ampliar miniatura de ${d}` }).click();
    await dialog().getByText("Duplicado", { exact: true }).waitFor();
    await shot("254-visor-duplicado");
    await page.keyboard.press("Escape");
    void e;
  });

  it("un protegido real se desbloquea dentro del visor con TEST_PASSWORD y «Quitar del lote» lo saca de la unión real", async () => {
    await resetApp({ view: "thumbs" });
    const { files, locked } = makeSet();
    const [a, b, c, , e] = names(files);
    await drop(files);
    for (const n of [a, b, c]) await waitThumb(n);
    await waitThumb(e, "locked");
    await page.getByRole("button", { name: `Detalles de ${e}` }).click();
    await dialog().waitFor();
    await dialog().getByText(/Protegido con contraseña/).first().waitFor();
    await shot("255-visor-protegido");
    const field = dialog().getByRole("textbox", { name: `Contraseña de ${e}` });
    await field.fill("incorrecta");
    await dialog().getByRole("button", { name: "Desbloquear" }).click();
    await dialog().getByText(/no abre el documento/).waitFor();
    await field.fill(TEST_PASSWORD);
    await dialog().getByRole("button", { name: "Desbloquear" }).click();
    await dialog().locator("img").first().waitFor({ timeout: 30000 });
    await waitFor(async () => (await dialog().getByRole("textbox").count()) === 0, "desaparece el campo de contraseña");
    await shot("256-visor-protegido-desbloqueado");

    // Quitar del lote: el documento sale de la lista y de la unión real.
    await dialog().getByRole("button", { name: "Cerrar" }).click();
    await dialog().waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Ampliar miniatura de ${c}` }).click();
    await page.getByRole("dialog", { name: c }).waitFor();
    await dialog().getByRole("button", { name: "Quitar del lote" }).click();
    await page.getByRole("button", { name: `Ampliar miniatura de ${c}` }).waitFor({ state: "detached" });
    await radio("Lista").click();
    await joinButton().waitFor();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const out = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(out.length, 1);
    const pagesSum = (f) => Number(qpdf("--show-npages", f).trim());
    const expected = pagesSum(files[0]) + pagesSum(files[1]) + pagesSum(files[3]) + Number(qpdf("--show-npages", `--password=${TEST_PASSWORD}`, locked).trim());
    assert.equal(pagesSum(path.join(DEST, out[0])), expected, "el lote tiene a, b, la duplicada y la protegida desbloqueada, sin c");
  });
});
