// Lote C (spec §5.15), parte 1: vista Lista / Miniaturas, miniaturas reales de la primera página, carga diferida y caché en disco.
// Facturas reales del corpus (copiadas). Las utilidades comunes están en miniaturas-comun.mjs.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, drop, joinButton, listDir, page, pagesOf, qpdf, rawInvoke, resetApp, shot, sleep, TEST_PASSWORD, trackCommands, useApp, waitFor, WORK } from "./harness.mjs";
import { cacheFiles, corpus, field, grid, imageInfo, loadReal, manyReal, names, radio, sha, skip, stateOf, stats, thumbSel, waitImage, waitThumb } from "./miniaturas-comun.mjs";

useApp();

describe("vistas Lista y Miniaturas", { skip }, () => {
  it("alterna entre Lista y Miniaturas sobre los mismos datos y recuerda la elección tras recargar", async () => {
    const files = await loadReal(4);
    assert.equal(await radio("Lista").getAttribute("aria-checked"), "true");
    await page.getByRole("list", { name: "Documentos por lote" }).waitFor();
    for (const n of names(files)) await waitThumb(n);
    await shot("100-vista-lista-con-miniaturas");

    await radio("Miniaturas").click();
    await grid().waitFor();
    assert.equal(await page.getByRole("list", { name: "Documentos por lote" }).count(), 0, "la lista de filas se oculta");
    for (const n of names(files)) await page.locator(`[data-slot="card-name"]`, { hasText: n }).waitFor();
    await page.getByText(/Lote 1 · /).waitFor();
    for (const n of names(files)) await waitThumb(n);
    await shot("101-vista-miniaturas");

    // La preferencia se guarda en settings.json y sobrevive a recargar la ventana.
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8")).view === "thumbs", "view guardada en settings.json");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await drop(files);
    await grid().waitFor();
    assert.equal(await radio("Miniaturas").getAttribute("aria-checked"), "true", "la ventana recargada abre en Miniaturas");

    await radio("Lista").click();
    await page.getByRole("list", { name: "Documentos por lote" }).waitFor();
    await waitFor(() => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8")).view === "list", "view vuelve a list");
  });

  it("el conmutador se maneja con el teclado (flechas) y no se puede quedar sin vista", async () => {
    await loadReal(2);
    await radio("Lista").focus();
    await page.keyboard.press("ArrowRight");
    await grid().waitFor();
    assert.equal(await radio("Miniaturas").getAttribute("aria-checked"), "true");
    await radio("Miniaturas").click();
    assert.equal(await radio("Miniaturas").getAttribute("aria-checked"), "true", "pulsar la activa no la desactiva");
    await page.keyboard.press("ArrowLeft");
    await page.getByRole("list", { name: "Documentos por lote" }).waitFor();
  });

  it("las miniaturas son páginas reales: la <img> cargó, no es un marcador y dos facturas distintas dan imágenes distintas", async () => {
    const files = await loadReal(3, "thumbs");
    const [a, b, c] = names(files);
    for (const n of [a, b, c]) await waitThumb(n);
    const [ia, ib, ic] = [await imageInfo(a), await imageInfo(b), await imageInfo(c)];
    for (const i of [ia, ib, ic]) {
      assert.ok(i.w >= 200 && i.h > i.w, `imagen de ${i.w}×${i.h} (factura A4 vertical)`);
      assert.ok(i.ink > 400, `la imagen tiene contenido (píxeles con tinta: ${i.ink})`);
    }
    assert.equal(new Set([ia.digest, ib.digest, ic.digest]).size, 3, "tres facturas, tres imágenes distintas");
    // Compara con lo que PDFium dibuja directamente (comando del motor): la <img> es esa misma imagen.
    const direct = await page.evaluate(
      async (p) => {
        const buf = await window.__TAURI_INTERNALS__.invoke("thumbnail", { path: p, width: 240, password: null });
        const d = await crypto.subtle.digest("SHA-256", buf);
        return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, "0")).join("");
      },
      files[0],
    );
    assert.equal(direct, ia.digest, "lo que muestra la tarjeta es exactamente la imagen del motor");
    assert.equal(ia.alt, "", "decorativa: el botón que la envuelve ya tiene nombre accesible");
    // Y en la lista, la misma factura sale con la miniatura pequeña (120 px).
    await radio("Lista").click();
    await grid().waitFor({ state: "detached" });
    await waitImage(a, "ul", 120);
    const small = await imageInfo(a, "ul");
    assert.equal(small.w, 120);
    assert.ok(small.ink > 100);
  });

  it("carga diferida: con 60 documentos solo se piden las miniaturas de lo visible, y al desplazarse llegan las demás", async () => {
    const files = manyReal(60);
    await resetApp({ view: "list" });
    const track = await trackCommands(["thumbnail"]);
    await drop(files);
    await page.getByText(names(files)[0], { exact: true }).waitFor({ timeout: 60000 });
    await page.getByText(names(files)[59], { exact: true }).waitFor({ timeout: 60000 });
    await waitThumb(names(files)[0]);
    await sleep(1500); // deja terminar lo que la cola tenga pendiente
    const first = await track.calls();
    const visible = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid^="thumb-"]')).filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).length);
    assert.ok(first.length > 0, "pidió las visibles");
    assert.ok(first.length < 60, `solo lo visible (+ el margen), no las 60: ${first.length} peticiones`);
    assert.ok(first.length <= visible + 12, `${first.length} peticiones para ${visible} filas visibles`);
    assert.ok(first.every((c) => c.width === 120 && c.hasPassword === false), "ancho de fila y sin contraseña");
    const lastName = names(files)[59];
    assert.ok(!first.some((c) => c.path.endsWith(lastName)), "la última fila aún no se pidió");
    assert.equal(await stateOf(lastName), "idle");
    await shot("102-lista-larga-carga-diferida");

    // Al desplazarse hasta el final, llegan las de abajo.
    await page.locator(thumbSel(lastName)).first().scrollIntoViewIfNeeded();
    await waitThumb(lastName);
    const second = await track.calls();
    assert.ok(second.length > first.length, `se pidieron más al desplazarse (${first.length} → ${second.length})`);
    assert.ok(second.some((c) => c.path.endsWith(lastName)));

    // Desplazamiento rápido de arriba a abajo: lo que se cruza de paso no se pide si salió de vista antes de empezar.
    await track.reset();
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(2500);
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 900) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 15));
      }
    });
    await sleep(2500);
    const rushed = await track.calls();
    assert.ok(rushed.length <= 60, "nunca más peticiones que documentos");
  });

  it("caché en disco: volver a cargar los mismos PDFs no vuelve a dibujar nada y un archivo cambiado sí", async () => {
    const files = await loadReal(5, "thumbs");
    for (const n of names(files)) await waitThumb(n);
    const afterFirst = await stats();
    assert.ok(afterFirst.renders >= 5, `dibujadas ${afterFirst.renders}`);
    assert.ok(cacheFiles().length >= 5, `archivos en thumbs: ${cacheFiles().length}`);
    assert.ok(afterFirst.bytes > 0 && afterFirst.bytes < 500 * 1024 * 1024);

    // Recarga completa de la ventana (se pierde la memoria del frontend): todo sale de la caché de disco.
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    const t0 = Date.now();
    await drop(files);
    for (const n of names(files)) await waitThumb(n);
    const cached = Date.now() - t0;
    const afterSecond = await stats();
    assert.equal(afterSecond.renders, afterFirst.renders, "la segunda carga no dibujó nada");
    assert.ok(afterSecond.hits >= afterFirst.hits + 5, `aciertos ${afterFirst.hits} → ${afterSecond.hits}`);
    assert.equal(afterSecond.files, afterFirst.files, "ni se añadieron archivos a la caché");
    process.stdout.write(`# caché: carga completa de 5 miniaturas desde disco en ${cached} ms (renders ${afterSecond.renders}, aciertos ${afterSecond.hits})\n`);

    // Cambiar el archivo (otro tamaño y otra fecha) invalida su miniatura, y solo la suya.
    fs.appendFileSync(files[0], "\n");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await drop(files);
    for (const n of names(files)) await waitThumb(n);
    const afterChange = await stats();
    assert.equal(afterChange.renders, afterSecond.renders + 1, "solo se vuelve a dibujar el archivo que cambió");
  });
});
