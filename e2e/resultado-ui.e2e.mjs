// Pantalla de resultado nueva (ResultBanner con cabecera, estadísticas, lotes, rutas y acciones) en sus cuatro variantes
// reales: éxito, con avisos (protegido + cortado reales), cancelado y fallido (destino inválido). Mientras se une o hay
// resultado, el área principal es solo progreso o resultado: sin barra de destino ni panel de Reglas hasta «Nuevo lote».
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEST, TEST_PASSWORD, WORK, corpusPdfs, clearOpenerLog, copyReal, drop, joinButton, listDir, openerCalls, page, qpdf, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { names } from "./miniaturas-comun.mjs";
import { loadMany, pageScroll, restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const corpus = corpusPdfs();
const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const heading = (name) => page.getByRole("heading", { name });
const panel = () => page.locator("aside[aria-label=Reglas]");
const destBar = () => page.getByRole("button", { name: "Mostrar u ocultar las reglas" });

/** Durante el resultado no hay barra de destino ni panel de Reglas, la página no se desplaza y el diseño ocupa el mismo contenedor. */
async function onlyResult(label) {
  assert.equal(await panel().count(), 0, `${label}: sin panel de Reglas`);
  assert.equal(await destBar().count(), 0, `${label}: sin barra de destino`);
  assert.equal(await page.getByTestId("batch-layout").count(), 1, `${label}: el contenedor del diseño sigue ahí`);
  const sc = await pageScroll();
  assert.ok(sc.sh <= sc.ch, `${label}: la página no se desplaza`);
}

/** Tras «Nuevo lote» vuelven la barra de destino y el panel. */
async function backToStart() {
  await page.getByRole("button", { name: "Nuevo lote" }).click();
  await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
  await panel().waitFor();
  await destBar().waitFor();
}

describe("variantes del resultado", { skip }, () => {
  it("éxito: título, lotes con «Abrir ubicación», rutas, acciones; sin barra ni Reglas; «Nuevo lote» los devuelve", async () => {
    await viewport(1200, 780);
    await resetApp();
    const files = copyReal(4);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 90000 });
    await onlyResult("éxito");
    const lots = page.getByRole("list", { name: "Lotes generados" });
    await lots.waitFor();
    assert.ok((await lots.locator("li").count()) >= 1);
    clearOpenerLog();
    await lots.getByRole("button", { name: "Abrir ubicación" }).first().click();
    await waitFor(async () => openerCalls().length > 0, "«Abrir ubicación» llama al sistema");
    assert.equal(openerCalls()[0].action, "reveal");
    const paths = page.getByRole("list", { name: "Rutas" });
    await paths.waitFor();
    assert.ok((await paths.textContent()).includes(DEST), "la ruta completa del destino está en el texto accesible");
    for (const b of ["Nuevo lote", "Reporte", "Abrir carpeta"]) await page.getByRole("button", { name: b }).first().waitFor();
    // Las dos columnas arrancan alineadas: mismo encabezado y tarjetas del mismo alto y a la misma altura.
    const top = async (loc) => (await loc.boundingBox()).y;
    const hLots = page.getByRole("heading", { name: "Lotes generados" });
    const hPaths = page.getByRole("heading", { name: "Ubicaciones" });
    assert.ok(Math.abs((await top(hLots)) - (await top(hPaths))) < 1, "los encabezados de ambas columnas están a la misma altura");
    const card = (list) => list.locator("li").first();
    assert.ok(Math.abs((await top(card(lots))) - (await top(card(paths)))) < 1, "las primeras tarjetas empiezan a la misma altura");
    assert.ok(Math.abs((await card(lots).boundingBox()).height - (await card(paths).boundingBox()).height) < 1, "las tarjetas tienen el mismo alto");
    await shot("260-resultado-exito");
    await backToStart();
    await shot("261-resultado-nuevo-lote");
  });

  it("con avisos: un protegido y un cortado reales quedan fuera y el resultado los lista; «Reintentar pendientes» existe", async () => {
    await viewport(1200, 780);
    await resetApp();
    const dir = path.join(WORK, "resultado-avisos");
    fs.mkdirSync(dir, { recursive: true });
    const copy = (i, name) => {
      const t = path.join(dir, name);
      fs.copyFileSync(corpus[i], t);
      return t;
    };
    const good = [copy(0, "r1_factura.pdf"), copy(1, "r2_factura.pdf")];
    const plain = copy(2, "tmp.pdf");
    const locked = path.join(dir, "r3_protegida.pdf");
    qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
    fs.rmSync(plain);
    const broken = copy(3, "r4_cortada.pdf");
    fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
    await drop([...good, locked, broken]);
    await page.getByText("r4_cortada.pdf").waitFor();
    await page.getByText(/Lote 1 ·/).waitFor();
    await joinButton().click();
    await heading("Unión terminada con avisos").waitFor({ timeout: 90000 });
    await onlyResult("avisos");
    const list = page.getByRole("list", { name: "Pendientes que quedaron fuera" });
    const items = (await list.locator("li").allInnerTexts()).join("|");
    assert.match(items, /r3_protegida\.pdf\s+Protegido/);
    assert.match(items, /r4_cortada\.pdf\s+Dañado/);
    await page.getByRole("button", { name: /Reintentar pendientes/ }).waitFor();
    await shot("262-resultado-avisos");
    await backToStart();
  });

  it("cancelado: «Unión cancelada», conserva lo sellado y no se muestran barra ni Reglas hasta «Nuevo lote»", async () => {
    await viewport(1200, 780);
    await resetApp();
    await loadMany(30);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 30 ·/).waitFor();
    await joinButton().click();
    await waitFor(() => listDir(DEST).filter((f) => f.endsWith(".pdf")).length >= 1, "al menos un lote sellado", 60000);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await heading("Unión cancelada").waitFor({ timeout: 60000 });
    await onlyResult("cancelado");
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
    await shot("263-resultado-cancelado");
    await backToStart();
  });

  it("fallido: un destino inválido da «La unión no se pudo completar» con el motivo", async () => {
    await viewport(1200, 780);
    const drive = "ZYXWVUTSRQPONM".split("").find((l) => !fs.existsSync(`${l}:\\`));
    await resetApp({ destination: `${drive}:\\sin\\unidad\\salida` });
    const files = copyReal(2);
    await drop(files);
    for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
    await joinButton().click();
    await heading("La unión no se pudo completar").waitFor({ timeout: 60000 });
    await onlyResult("fallido");
    await shot("264-resultado-fallido");
    for (const f of files) assert.ok(fs.existsSync(f), "los originales siguen ahí");
    await backToStart();
  });

  it("el resultado a 720×560 y a 900×640 no desborda la ventana", async () => {
    for (const [w, h] of [[900, 640], [720, 560]]) {
      await viewport(w, h);
      await resetApp();
      const files = copyReal(3);
      await drop(files);
      for (const n of names(files)) await page.getByText(n, { exact: true }).first().waitFor();
      await joinButton().click();
      await heading("Todo unido correctamente").waitFor({ timeout: 90000 });
      await onlyResult(`resultado ${w}×${h}`);
      const nuevo = page.getByRole("button", { name: "Nuevo lote" }).first();
      await nuevo.scrollIntoViewIfNeeded();
      const box = await nuevo.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= h && box.x + box.width <= w, `«Nuevo lote» se alcanza dentro de ${w}×${h}`);
      await shot(`265-resultado-${w}x${h}`);
    }
  });
});
