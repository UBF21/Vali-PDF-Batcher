// Spec F (normalizar el tamaño de página): ventana real y qpdf real. El bloque «Tamaño de página» de Reglas calcula cuántas páginas cambian,
// «Rellenar» pide confirmación una sola vez, y la unión deja cada página del lote en el tamaño pedido con enlaces, índice y cifrado intactos.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { choose, DEST, joinButton, listDir, makeInput, page, qpdf, QPDF, shot, TEST_PASSWORD, useApp, waitFor } from "./harness.mjs";
import { execFileSync } from "node:child_process";
import { heading, load, runAndWait, sha } from "./lote-b.mjs";

useApp();

const A4 = [595.2756, 841.8898];
const LETTER = [612, 792];
const SET = { maxPages: 50, maxBytes: null, slackPercent: 0, indexSheet: false, summary: true, bookmarks: true, normalizeSize: true, normalizeTarget: "a4", normalizeMode: "fit", normalizeKeepOrientation: true, fillAck: true };
const outputs = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
/** Un enlace de `buildPdf` (`/Rect [60 60 200 100]`). */
const LINK = [60, 60, 200, 100];

/** Geometría de cada página según qpdf: tamaño visible (con /Rotate), /Rotate, si queda CropBox y los /Rect de sus anotaciones. */
function geometry(file, password) {
  const args = password ? [`--password=${password}`] : [];
  const json = JSON.parse(qpdf(...args, "--json=2", "--json-key=pages", "--json-key=qpdf", file));
  const objs = json.qpdf[1];
  const dict = (ref) => objs[`obj:${ref}`].value;
  return json.pages.map((p) => {
    const d = dict(p.object);
    const [x0, y0, x1, y1] = d["/MediaBox"];
    const rotate = ((d["/Rotate"] ?? 0) % 360 + 360) % 360;
    const [w, h] = [x1 - x0, y1 - y0];
    const swap = rotate === 90 || rotate === 270;
    const annots = (d["/Annots"] ?? []).map((a) => dict(a)["/Rect"]);
    return { w: swap ? h : w, h: swap ? w : h, rawW: w, rawH: h, rotate, origin: [x0, y0], cropBox: d["/CropBox"] !== undefined, annots };
  });
}

/** Rect esperado de `LINK` tras ajustar (`mode = "fit"`) o rellenar una página `from` al tamaño `to`: la matriz centrada del spec §2.2. */
function expectedRect(from, to, mode) {
  const s = (mode === "fit" ? Math.min : Math.max)(to[0] / from[0], to[1] / from[1]);
  const dx = (to[0] - from[0] * s) / 2;
  const dy = (to[1] - from[1] * s) / 2;
  return [LINK[0] * s + dx, LINK[1] * s + dy, LINK[2] * s + dx, LINK[3] * s + dy];
}

const summary = () => {
  const csv = listDir(DEST).find((f) => /^Resumen_.*\.csv$/.test(f));
  assert.ok(csv, "hay resumen");
  return fs.readFileSync(path.join(DEST, csv), "utf8");
};
const modeCombo = () => page.getByRole("combobox", { name: "Modo", exact: true });
const askFill = () => page.getByText("Rellenar puede recortar", { exact: true });

describe("tamaño de página: panel de Reglas (spec F)", () => {
  it("el interruptor muestra las opciones, cuenta las páginas que cambian y «Rellenar» pide confirmación una sola vez", async () => {
    const files = makeInput([
      { name: "1-a4.pdf", pages: 2 },
      { name: "2-carta.pdf", pages: 4, size: LETTER },
      { name: "3-apaisado.pdf", pages: 1, size: [842, 595] },
    ]);
    await load(files, { normalizeSize: false, fillAck: false });
    const sw = page.getByRole("switch", { name: "Tamaño de página" });
    await sw.waitFor();
    assert.equal(await page.getByTestId("size-options").count(), 0, "apagado: sin opciones");
    await sw.click();
    await page.getByTestId("size-options").waitFor();
    await waitFor(async () => /Se ajustarán 4 de 7 páginas\./.test((await page.getByTestId("size-count").innerText().catch(() => "")) ?? ""), "A4: cambian la Carta (4), no la A4 ni la apaisada");
    await choose("Tamaño", "Carta");
    await waitFor(async () => /Se ajustarán 3 de 7 páginas\./.test((await page.getByTestId("size-count").innerText().catch(() => "")) ?? ""), "Carta: cambian la A4 (2) y la apaisada (1)");
    await page.getByTestId("size-preview").scrollIntoViewIfNeeded();
    assert.deepEqual(await page.getByTestId("after-page").evaluateAll((g) => g.map((x) => x.dataset.landscape)), ["false", "true", "false"], "«Después» respeta la orientación: la apaisada sigue apaisada");
    await shot("279-tamano-de-pagina-reglas");

    await choose("Modo", "Rellenar (puede recortar)");
    await askFill().waitFor();
    await page.getByRole("button", { name: "Ahora no", exact: true }).click();
    await waitFor(async () => (await askFill().count()) === 0, "el aviso se cierra");
    assert.match(await modeCombo().innerText(), /Ajustar/, "cancelar deja el modo anterior");

    await choose("Modo", "Rellenar (puede recortar)");
    await askFill().waitFor();
    await page.getByRole("button", { name: "Rellenar", exact: true }).click();
    await waitFor(async () => /Rellenar/.test(await modeCombo().innerText()), "el modo pasa a Rellenar");

    await choose("Modo", "Ajustar (sin recortar)");
    await choose("Modo", "Rellenar (puede recortar)");
    await waitFor(async () => /Rellenar/.test(await modeCombo().innerText()), "Rellenar otra vez");
    assert.equal(await askFill().count(), 0, "el aviso solo sale la primera vez");
  });
});

describe("tamaño de página: la unión real (spec F)", () => {
  it("A4 ajustar: cada página queda en A4 (vertical u horizontal), sin giro ni cajas sobrantes, y los originales no cambian", async () => {
    const files = makeInput([
      { name: "1-a4.pdf", pages: 1 },
      { name: "2-carta.pdf", pages: 2, size: LETTER },
      { name: "3-apaisado.pdf", pages: 1, size: [842, 595] },
      { name: "4-rotada.pdf", pages: 1, rotate: 90 },
      { name: "5-a3.pdf", pages: 1, size: [842, 1191] },
    ]);
    const before = files.map(sha);
    await load(files, SET);
    await runAndWait();
    await heading("Todo unido correctamente").waitFor();
    const [out] = outputs();
    const g = geometry(path.join(DEST, out));
    assert.equal(g.length, 6);
    const [p1, p2, p3, p4, p5, p6] = g;
    assert.ok(near(p1.w, 595, 1) && near(p1.h, 842, 1), "la A4 que ya cumplía no se toca (±1 pt)");
    for (const [i, p] of [[2, p2], [3, p3], [6, p6]]) assert.ok(near(p.w, A4[0], 0.1) && near(p.h, A4[1], 0.1), `página ${i}: A4 vertical (${p.w}×${p.h})`);
    assert.ok(near(p4.w, 842, 1) && near(p4.h, 595, 1), "la apaisada que ya cumplía no se toca");
    assert.ok(near(p5.w, A4[1], 0.1) && near(p5.h, A4[0], 0.1) && p5.rotate === 0, `la rotada queda A4 horizontal con /Rotate 0 (${p5.w}×${p5.h}, giro ${p5.rotate})`);
    for (const [i, p] of g.entries()) assert.ok(!p.cropBox, `página ${i + 1}: sin CropBox`);
    assert.deepEqual(files.map(sha), before, "los originales no cambian");
    assert.match(summary(), /tamano_pagina";"A4 \(ajustar\)/);
    await shot("280-tamano-de-pagina-resultado");
  });

  it("los enlaces siguen donde estaban: su Rect se transforma con la misma matriz (±0,5 pt)", async () => {
    const files = makeInput([{ name: "carta.pdf", pages: 1, size: LETTER, link: [1] }]);
    await load(files, SET);
    await runAndWait();
    const [out] = outputs();
    const [p] = geometry(path.join(DEST, out));
    assert.equal(p.annots.length, 1, "el enlace sobrevive");
    const want = expectedRect(LETTER, A4, "fit");
    p.annots[0].forEach((v, i) => assert.ok(near(v, want[i], 0.5), `Rect[${i}] = ${v}, esperado ${want[i].toFixed(2)}`));
  });

  it("Rellenar: Carta sobre A4 cubre la página y el Rect del enlace sigue la matriz de relleno", async () => {
    const files = makeInput([{ name: "carta.pdf", pages: 1, size: LETTER, link: [1] }]);
    await load(files, { ...SET, normalizeMode: "fill" });
    await runAndWait();
    const [out] = outputs();
    const [p] = geometry(path.join(DEST, out));
    assert.ok(near(p.w, A4[0], 0.1) && near(p.h, A4[1], 0.1), `A4 (${p.w}×${p.h})`);
    const want = expectedRect(LETTER, A4, "fill");
    p.annots[0].forEach((v, i) => assert.ok(near(v, want[i], 0.5), `Rect[${i}] = ${v}, esperado ${want[i].toFixed(2)}`));
    assert.match(summary(), /tamano_pagina";"A4 \(rellenar\)/);
  });

  it("Forzar vertical: la apaisada se ve en vertical aunque el contenido gire", async () => {
    const files = makeInput([{ name: "1-a4.pdf", pages: 1 }, { name: "2-apaisado.pdf", pages: 1, size: [842, 595] }]);
    await load(files, { ...SET, normalizeKeepOrientation: false });
    await runAndWait();
    const [out] = outputs();
    for (const [i, p] of geometry(path.join(DEST, out)).entries()) assert.ok(p.h > p.w && near(p.w, A4[0], 1), `página ${i + 1} vertical A4 (${p.w}×${p.h})`);
  });

  it("la hoja índice nace con el tamaño elegido (Carta) y la A4 se ajusta a Carta", async () => {
    const files = makeInput([{ name: "1-a4.pdf", pages: 1 }, { name: "2-carta.pdf", pages: 1, size: LETTER }]);
    await load(files, { ...SET, normalizeTarget: "letter", indexSheet: true });
    await runAndWait();
    const [out] = outputs();
    const g = geometry(path.join(DEST, out));
    assert.equal(g.length, 3, "índice + 2 páginas");
    for (const [i, p] of g.entries()) assert.ok(near(p.w, 612, 0.1) && near(p.h, 792, 0.1), `página ${i + 1}: Carta (${p.w}×${p.h})`);
  });

  it("con el cifrado de salida activo el PDF queda cifrado Y normalizado", async () => {
    const files = makeInput([{ name: "1-a4.pdf", pages: 1 }, { name: "2-carta.pdf", pages: 2, size: LETTER }]);
    await load(files, { ...SET, encryptOutput: true });
    await joinButton().click();
    const dialog = page.getByTestId("encrypt-dialog");
    await dialog.waitFor();
    await dialog.getByLabel("Contraseña para abrir").fill(TEST_PASSWORD);
    await dialog.getByLabel("Repetir contraseña").fill(TEST_PASSWORD);
    await dialog.getByRole("button", { name: "Cifrar y unir" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const [out] = outputs();
    const file = path.join(DEST, out);
    assert.throws(() => execFileSync(QPDF, ["--check", file], { stdio: "pipe" }), "sin la clave no abre");
    const g = geometry(file, TEST_PASSWORD);
    assert.equal(g.length, 3);
    for (const [i, p] of g.slice(1).entries()) assert.ok(near(p.w, A4[0], 0.1) && near(p.h, A4[1], 0.1), `página ${i + 2} normalizada (${p.w}×${p.h})`);
  });

  it("apagado, la unión no toca los tamaños; con todo ya del mismo tamaño no se reescribe nada", async () => {
    const mixed = makeInput([{ name: "1-a4.pdf", pages: 1 }, { name: "2-carta.pdf", pages: 1, size: LETTER }]);
    await load(mixed, { ...SET, normalizeSize: false });
    await runAndWait();
    const [off] = outputs();
    const g = geometry(path.join(DEST, off));
    assert.ok(near(g[1].w, 612, 0.001) && near(g[1].h, 792, 0.001), "apagado: la Carta sigue siendo Carta");
    assert.doesNotMatch(summary(), /tamano_pagina/, "apagado: el resumen no menciona el tamaño");

    const same = makeInput([{ name: "1-a.pdf", pages: 2 }, { name: "2-b.pdf", pages: 2 }]);
    await load(same, SET);
    await runAndWait();
    const [on] = outputs();
    for (const [i, p] of geometry(path.join(DEST, on)).entries()) assert.ok(p.w === 595 && p.h === 842, `página ${i + 1}: intacta, ${p.w}×${p.h} (sin reescribir a 595,28)`);
  });
});
