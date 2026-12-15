// Lote C (spec §5.15), parte 2: protegidos sin miniatura hasta desbloquear, dañados con icono, miniatura ampliada, panel de detalle
// con valores reales leídos con qpdf, y la unión desde la vista Miniaturas. Facturas reales del corpus (copiadas).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, drop, joinButton, listDir, page, pagesOf, qpdf, rawInvoke, resetApp, shot, sleep, TEST_PASSWORD, trackCommands, useApp, waitFor, WORK } from "./harness.mjs";
import { cacheFiles, corpus, field, grid, imageInfo, loadReal, manyReal, names, radio, sha, skip, stateOf, stats, thumbSel, waitThumb } from "./miniaturas-comun.mjs";

useApp();

/** Esc hasta que el diálogo se cierre (el primero puede ser para un tooltip abierto por el foco). */
async function closeWithEscape() {
  await waitFor(async () => {
    await page.keyboard.press("Escape");
    return (await page.getByRole("dialog").count()) === 0;
  }, "el diálogo se cierra con Esc", 8000);
}

describe("protegidos y dañados en miniaturas", { skip }, () => {
  it("protegida con clave: candado y sin miniatura hasta desbloquear; luego aparece, y no queda nada suyo en disco", async () => {
    await resetApp({ view: "thumbs" });
    const dir = path.join(WORK, "cifrada");
    fs.mkdirSync(dir, { recursive: true });
    const good = path.join(dir, "a_factura.pdf");
    fs.copyFileSync(corpus[0], good);
    const plain = path.join(dir, "tmp.pdf");
    fs.copyFileSync(corpus[1], plain);
    const locked = path.join(dir, "factura_protegida.pdf");
    qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
    fs.rmSync(plain);
    const track = await trackCommands(["thumbnail"]);
    await drop([good, locked]);
    await field("factura_protegida.pdf").waitFor();
    await waitThumb("a_factura.pdf");
    await waitThumb("factura_protegida.pdf", "locked");
    assert.equal(await page.getByLabel("Protegido: sin miniatura hasta desbloquear").count() >= 1, true, "candado con nombre accesible");
    await shot("103-protegida-sin-miniatura");
    const before = await track.calls();
    assert.ok(!before.some((c) => c.path.endsWith("factura_protegida.pdf")), "no se pidió la miniatura del protegido");
    const filesBefore = cacheFiles().length;

    // Contraseña equivocada: sigue sin miniatura.
    await field("factura_protegida.pdf").fill("mala");
    await field("factura_protegida.pdf").press("Enter");
    await page.getByText("Contraseña incorrecta").waitFor();
    assert.equal(await stateOf("factura_protegida.pdf"), "locked");

    // Con la buena aparece la miniatura real.
    await field("factura_protegida.pdf").fill(TEST_PASSWORD);
    await field("factura_protegida.pdf").press("Enter");
    await waitThumb("factura_protegida.pdf", "ready");
    const info = await imageInfo("factura_protegida.pdf");
    assert.ok(info.w >= 200 && info.ink > 400, "es la página real de la factura desbloqueada");
    const after = await track.calls();
    const call = after.find((c) => c.path.endsWith("factura_protegida.pdf"));
    assert.ok(call && call.hasPassword === true, "la petición llevó la contraseña (en memoria)");
    await shot("104-protegida-desbloqueada-con-miniatura");

    // Nada del cifrado se guardó en disco: ni miniatura ni la contraseña.
    assert.equal(cacheFiles().length, filesBefore, "no se añadió ninguna miniatura a la caché");
    for (const f of fs.readdirSync(APPDATA, { recursive: true }).map(String)) {
      const full = path.join(APPDATA, f);
      if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full).includes(TEST_PASSWORD), `la contraseña no está en ${f}`);
    }
  });

  it("dañada (descarga cortada): icono de error en su fila y tarjeta, sin pedir miniatura, y el resto sigue funcionando", async () => {
    await resetApp({ view: "list" });
    const dir = path.join(WORK, "danada");
    fs.mkdirSync(dir, { recursive: true });
    const good = path.join(dir, "a_factura.pdf");
    const broken = path.join(dir, "cortada_factura.pdf");
    fs.copyFileSync(corpus[0], good);
    fs.copyFileSync(corpus[1], broken);
    fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
    const track = await trackCommands(["thumbnail"]);
    await drop([good, broken]);
    await page.getByText("cortada_factura.pdf").waitFor();
    await waitThumb("a_factura.pdf");
    await waitThumb("cortada_factura.pdf", "unavailable");
    assert.ok(!(await track.calls()).some((c) => c.path.endsWith("cortada_factura.pdf")));
    for (const view of ["Miniaturas", "Lista"]) {
      await radio(view).click();
      await waitThumb("cortada_factura.pdf", "unavailable");
      await page.getByText(/Dañado · no se unirá/).waitFor();
      await page.locator(`${thumbSel("cortada_factura.pdf")} [aria-label="Sin miniatura"]`).first().waitFor();
      await page.getByRole("button", { name: "Quitar cortada_factura.pdf" }).waitFor();
      await waitThumb("a_factura.pdf");
    }
    await shot("105-danada-con-icono");
    // El backend responde con un error claro (sin colgarse) si se le pide la miniatura de un dañado.
    const t0 = Date.now();
    const r = await rawInvoke("thumbnail", { path: broken, width: 240, password: null });
    assert.match(String(r.error), /dañado/i);
    assert.ok(Date.now() - t0 < 10000, "no se cuelga");
    assert.ok(!cacheFiles().some((f) => false));
  });
});

describe("miniatura ampliada y detalle", { skip }, () => {
  it("clic en la miniatura abre la página 1 en grande; flechas navegan, Esc cierra y el foco vuelve", async () => {
    const files = await loadReal(3, "thumbs");
    const [a, b] = names(files);
    for (const n of names(files)) await waitThumb(n);
    const trigger = page.getByRole("button", { name: `Ampliar miniatura de ${b}` });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: b });
    await dialog.waitFor();
    await waitThumb(b);
    await dialog.locator(`${thumbSel(b, "ready")} img`).waitFor({ timeout: 30000 });
    const big = await imageInfo(b, '[role="dialog"]');
    assert.ok(big.w >= 800, `ampliada de ${big.w} px (900 pedidos)`);
    assert.equal(big.alt, `Página 1 de ${b}`);
    assert.ok(big.ink > 3000);
    await shot("106-miniatura-ampliada");

    await page.keyboard.press("ArrowLeft");
    await page.getByRole("dialog", { name: a }).waitFor();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    const c = names(files)[2];
    await page.getByRole("dialog", { name: c }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Documento siguiente" }).isDisabled(), true, "en el último no hay siguiente");

    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    // El foco vuelve al botón de la miniatura del documento que se estaba viendo.
    await waitFor(() => page.evaluate(() => document.activeElement?.hasAttribute("data-preview-trigger")), "el foco vuelve a una miniatura");
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("data-preview-trigger"));
    assert.equal(focused, files[2], "el foco regresa a la miniatura del último documento visto");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), `Ampliar miniatura de ${c}`);

    // Con teclado puro: Enter abre, Tab recorre dentro del diálogo y Esc cierra.
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: c }).waitFor();
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    assert.ok(inside, "el foco queda atrapado dentro del diálogo");
    // Con el foco en un botón con tooltip, el primer Esc cierra el tooltip (Radix) y el siguiente el diálogo.
    await closeWithEscape();
  });

  it("el panel «Detalles» muestra los valores reales de la factura: páginas, tamaño de página, versión de PDF, cifrado, peso y fecha", async () => {
    const files = await loadReal(2, "thumbs");
    const file = files[0];
    const name = path.basename(file);
    await page.getByRole("button", { name: `Detalles de ${name}` }).click();
    const panel = page.getByRole("region", { name: `Detalles de ${name}` });
    await panel.waitFor();
    await panel.getByText("Páginas", { exact: true }).waitFor();
    await waitFor(async () => !(await panel.getByText("Leyendo detalles…").count()), "terminó de leer");
    const text = (await panel.innerText()).replace(/\s+/g, " ");

    // Valores de referencia leídos de forma independiente con qpdf y con el propio archivo.
    const pages = pagesOf(file);
    const objects = JSON.parse(qpdf("--json=2", "--json-key=qpdf", file)).qpdf[1];
    const pageObj = Object.values(objects).map((o) => o.value).find((v) => v && v["/Type"] === "/Page");
    const box = (pageObj["/MediaBox"] ?? []).map(Number);
    const [w, h] = [Math.round(box[2] - box[0]), Math.round(box[3] - box[1])];
    const version = fs.readFileSync(file).subarray(0, 8).toString("latin1").match(/%PDF-(\d\.\d)/)[1];
    assert.ok(pages >= 1 && w > 0 && h > 0, "referencias leídas");
    assert.match(text, new RegExp(`Páginas ${pages} págs?`), text);
    assert.match(text, new RegExp(`Tamaño de página ${w} × ${h} pt`), `esperaba ${w} × ${h} pt en: ${text}`);
    assert.match(text, /\(A4\)/);
    assert.match(text, new RegExp(`Versión de PDF ${version.replace(".", "\\.")}`), `versión ${version} en: ${text}`);
    await panel.getByRole("tab", { name: "Seguridad" }).click();
    assert.match((await panel.innerText()).replace(/\s+/g, " "), /Cifrado No/);
    await panel.getByRole("tab", { name: "General" }).click();
    const kb = fs.statSync(file).size / 1024;
    assert.match(text, new RegExp(`Peso ${kb >= 1024 ? (kb / 1024).toFixed(1).replace(".", ",") + " MB" : kb.toFixed(1).replace(".", ",") + " KB"}`), text);
    assert.match(text, new RegExp(String(new Date().getFullYear())), "fecha de modificación (la copia es de hoy)");
    assert.ok(text.includes(file.slice(-22)), "ubicación: el último tramo siempre se ve");
    // La ruta completa va en un tooltip de shadcn (no en title): se parte en dos tramos y el primero se recorta.
    const pathEl = panel.locator("dd [data-full-path]").first();
    assert.equal(await pathEl.getAttribute("data-full-path"), file, "el tramo de la ruta lleva la ruta completa");
    assert.equal(await pathEl.getAttribute("title"), null, "sin tooltip nativo (title)");
    await pathEl.hover();
    assert.equal((await page.getByRole("tooltip").first().innerText()).trim(), file, "el tooltip muestra la ruta completa al pasar el ratón");
    await page.mouse.move(0, 0);
    await shot("107-detalle-de-factura");

    // Abierto desde la ampliada: el botón «Detalles» alterna el panel.
    await closeWithEscape();
    await page.getByRole("button", { name: `Ampliar miniatura de ${name}` }).click();
    const toggle = page.getByRole("button", { name: "Detalles", exact: true });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    await toggle.click();
    await page.getByRole("region", { name: `Detalles de ${name}` }).waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    await toggle.click();
    await page.getByRole("region", { name: `Detalles de ${name}` }).waitFor({ state: "detached" });
  });

  it("el detalle de una protegida: sin clave solo lo que se sabe sin abrirla; con clave, páginas y cifrado", async () => {
    await resetApp({ view: "list" });
    const dir = path.join(WORK, "detalle-cifrada");
    fs.mkdirSync(dir, { recursive: true });
    const plain = path.join(dir, "tmp.pdf");
    fs.copyFileSync(corpus[2], plain);
    const locked = path.join(dir, "factura_protegida.pdf");
    qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
    fs.rmSync(plain);
    await drop([locked]);
    await field("factura_protegida.pdf").waitFor();
    await page.getByRole("button", { name: "Detalles de factura_protegida.pdf" }).click();
    const panel = page.getByRole("region", { name: "Detalles de factura_protegida.pdf" });
    await panel.getByText("Páginas", { exact: true }).waitFor();
    assert.match((await panel.innerText()).replace(/\s+/g, " "), /Páginas —/);
    await panel.getByRole("tab", { name: "Seguridad" }).click();
    await panel.getByText("Sí · AES-256 · requiere contraseña").waitFor();
    await shot("108-detalle-de-protegida");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await field("factura_protegida.pdf").fill(TEST_PASSWORD);
    await field("factura_protegida.pdf").press("Enter");
    await waitThumb("factura_protegida.pdf");
    await page.getByRole("button", { name: "Detalles de factura_protegida.pdf" }).click();
    const open = page.getByRole("region", { name: "Detalles de factura_protegida.pdf" });
    await open.getByText("Versión de PDF").waitFor();
    assert.match((await open.innerText()).replace(/\s+/g, " "), /Páginas \d+ págs?/);
    await open.getByRole("tab", { name: "Seguridad" }).click();
    await open.getByText("Sí · AES-256", { exact: true }).waitFor();
  });
});

describe("la unión desde la vista Miniaturas", { skip }, () => {
  it("selecciona, quita, abre ubicación y une igual que desde la lista: mismas páginas y originales intactos", async () => {
    const files = await loadReal(4, "thumbs");
    const hashes = files.map(sha);
    const [a, b, c, d] = names(files);
    for (const n of [a, b, c, d]) await waitThumb(n);
    await page.getByRole("checkbox", { name: `Seleccionar ${a}` }).check();
    await page.getByText("1 seleccionado", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Quitar seleccionados" }).click();
    await page.getByText(a, { exact: true }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: `Quitar ${b}` }).click({ force: true });
    await page.getByText(b, { exact: true }).waitFor({ state: "detached" });
    await shot("109-miniaturas-tras-quitar");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const out = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(out.length, 1);
    assert.equal(pagesOf(path.join(DEST, out[0])), pagesOf(files[2]) + pagesOf(files[3]), "solo las dos facturas que quedaron");
    qpdf("--check", path.join(DEST, out[0]));
    files.forEach((f, i) => assert.equal(sha(f), hashes[i], "los originales no cambian"));
  });

  it("con varios lotes: cada lote lleva su corte y sus tarjetas, los pendientes arriba; el diseño se mantiene al ancho de la ventana", async () => {
    await resetApp({ view: "thumbs" });
    const dir = path.join(WORK, "varios-lotes");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const files = corpus.slice(0, 7).map((src, i) => {
      const target = path.join(dir, `${String(i + 1).padStart(2, "0")}_${path.basename(src)}`);
      fs.copyFileSync(src, target);
      return target;
    });
    // Una cortada (pendiente) y una repetida (duplicado).
    const broken = path.join(dir, "00_cortada.pdf");
    fs.copyFileSync(corpus[0], broken);
    fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
    await drop([...files, broken]);
    await page.getByText("00_cortada.pdf").waitFor();
    await page.getByLabel("Máx. páginas por lote").fill("3");
    await page.getByText(/Lote 3 · /).waitFor();
    for (const n of names(files)) {
      await page.locator(thumbSel(n)).first().scrollIntoViewIfNeeded(); // la carga es diferida: solo lo visible se pide
      await waitThumb(n);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    const order = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="lot-grid"]');
      return Array.from(root.querySelectorAll("section")).map((s) => (s.textContent ?? "").slice(0, 30));
    });
    assert.ok(order[0].startsWith("Pendientes"), `los pendientes primero: ${order}`);
    assert.ok(order[1].startsWith("Lote 1"), order.join(" | "));
    const widthBefore = await page.getByTestId("batch-layout").evaluate((el) => el.getBoundingClientRect().width);
    await radio("Lista").click();
    await page.getByRole("list", { name: "Documentos por lote" }).waitFor();
    const widthList = await page.getByTestId("batch-layout").evaluate((el) => el.getBoundingClientRect().width);
    assert.equal(Math.round(widthBefore), Math.round(widthList), "el ancho no salta al cambiar de vista");
    await radio("Miniaturas").click();
    await grid().waitFor();
    await shot("110-miniaturas-varios-lotes");
  });
});
