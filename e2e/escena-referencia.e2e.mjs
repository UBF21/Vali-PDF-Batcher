// Escena «uniendo» contra la referencia 02-animacion-proceso-v2-aprobada (spec §11.2; spec I §3.11, criterio (e)): GEOMETRÍA y
// TIEMPOS medidos en la ventana real con getBoundingClientRect, getComputedStyle y getAnimations, más un registro de cada
// `Element.animate`. El motor se sustituye (start_merge interceptado, como la pantalla «uniendo» de `visual.e2e.mjs`) y se emite
// un guion de progreso con las fases reales del motor (analyze, group, merge, seal, save, originals, reports, terminado): cada
// medida cae siempre en el mismo punto. Solo PDFs de práctica sintéticos (nunca el corpus de facturas).
//
// Tolerancias: ±8 px en tamaños y posiciones tomados del CSS de la referencia (los fija la spec I §3.11); ±1 px en relaciones
// internas (orden, separaciones, centrado); duraciones de animación exactas al milisegundo (son datos de la animación, no relojes);
// tiempos de reloj (pausa tras sellar, cierre) ±120-150 ms: la ventana de depuración no garantiza más.
//
// La referencia es un prototipo de 26 lotes en una tarjeta de 1 000 px; la app compone la pantalla de otra forma aprobada
// (estadísticas a la derecha, muro adaptable al espacio: lote G de la auditoría). Se comparan las piezas (fases, porcentaje, barra,
// tarjeta del lote, anillo, montón, hojas, cuadernillo, muro, franja, verificaciones, insignia) y sus relaciones, no la posición
// absoluta de la escena en la ventana. La referencia NO se compara por píxeles (datos simulados; spec I §3.11).
//
// Con E2E_RELEASE=1 usa el build de producción (`target/release`) y además exige 60 fps durante los vuelos y el cierre.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { RELEASE_EXE, SHOTS, page, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { pageScroll, restoreViewport, viewport } from "./ui-helpers.mjs";
import * as S from "./escena-referencia-comun.mjs";
import { checkCelebration, checkClosingTimes } from "./escena-referencia-cierre.mjs";

const { TOL, near, note } = S;
const RELEASE = process.env.E2E_RELEASE === "1";
const skip = RELEASE && !fs.existsSync(RELEASE_EXE) ? `falta el build de producción (${RELEASE_EXE})` : false;
useApp(RELEASE ? { exe: RELEASE_EXE } : {});
afterEach(restoreViewport);

/** Fases (`.phs`): insignias de 32 px, conectores de 32 × 2 px, 8 px entre piezas, píldora de 6 + 32 + 6 + 2 = 46 px. */
async function checkPhases() {
  const badges = await S.rects("[data-slot=phase-badge]");
  const links = await S.rects("[data-slot=phase-link]");
  assert.equal(badges.length, 4);
  badges.forEach((b, i) => (near(b.w, 32, TOL, `insignia ${i + 1} ancho`), near(b.h, 32, TOL, `insignia ${i + 1} alto`)));
  links.forEach((l, i) => (near(l.w, 32, TOL, `conector ${i + 1} ancho`), near(l.h, 2, 1, `conector ${i + 1} alto`), near(badges[i + 1].x - l.r, 8, 1, `conector ${i + 1} → insignia`)));
  assert.ok(badges.every((b, i) => i === 0 || b.x > badges[i - 1].r), "Analizar, Agrupar, Unir y Guardar de izquierda a derecha");
  near((await S.rect("ol[aria-label='Fases de la unión']")).h, 46, TOL, "píldora de fases (alto)");
  assert.deepEqual(await S.css("[data-testid=run-pct]", ["font-size", "font-weight"]), { "font-size": "48px", "font-weight": "600" }, "porcentaje de 48 px");
  near((await S.rect("[data-slot=progress]")).h, 8, TOL, "barra de progreso (alto)");
}

/** Tarjeta del lote (`.lotcard`): 360 px, radio 16, relleno 12/16/16; anillo 104; montón 112; hojas 72 × 90 colocadas como `.ly`. */
async function checkCard() {
  const card = await S.rect("[data-testid=run-card]");
  near(card.w, 360, TOL, "tarjeta del lote (ancho)");
  const pad = await S.css("[data-testid=run-card]", ["border-top-left-radius", "padding-top", "padding-left", "padding-bottom"]);
  assert.deepEqual(pad, { "border-top-left-radius": "16px", "padding-top": "12px", "padding-left": "16px", "padding-bottom": "16px" });
  const ring = await S.rect("[data-testid=run-card] [data-testid=run-ring]");
  const stack = await S.rect("[data-testid=run-stack]");
  [[ring.w, 104, "anillo ancho"], [ring.h, 104, "anillo alto"], [stack.w, 112, "montón ancho"], [stack.h, 112, "montón alto"]].forEach(([g, w, k]) => near(g, w, TOL, k));
  near(card.r - 17 - stack.r, 0, 1, "el montón pegado al borde derecho del contenido (margin-left: auto)");
  near(ring.y + ring.h / 2, stack.y + stack.h / 2, TOL, "anillo y montón en la misma fila");
  const sheets = await S.rects("[data-testid=run-card] [data-testid=run-sheet]");
  assert.equal(sheets.length, 3, "las tres hojas del lote 1 en el montón");
  sheets.forEach((s, i) => (near(s.w, 72, TOL, `hoja ${i + 1} ancho`), near(s.h, 90, TOL, `hoja ${i + 1} alto`)));
  // `bottom = 6 + off` y `left` alterno 12/18 px, con off = 0, 4 (12 págs) y 9 (30 págs).
  assert.deepEqual(sheets.map((s) => [Math.round(s.x - stack.x), Math.round(stack.b - s.b)]), [[12, 6], [18, 10], [12, 15]], "posición de cada hoja");
  return stack;
}

/** Muro: una columna por lote en orden, cabecera de 20 px centrada sobre sus recuadros, separaciones iguales, muro centrado. */
async function checkWall() {
  const cols = await page.evaluate(() =>
    [...document.querySelectorAll("[data-testid=run-wall] > li")].map((li) => {
      const [h, t] = [li.firstElementChild.getBoundingClientRect(), li.lastElementChild.getBoundingClientRect()];
      return { lot: Number(li.getAttribute("data-lot")), headC: h.left + h.width / 2, headH: h.height, headB: h.bottom, tilesC: t.left + t.width / 2, tilesT: t.top, l: t.left, r: t.right };
    }),
  );
  assert.deepEqual(cols.map((c) => c.lot), [1, 2, 3], "columnas en el orden de los lotes");
  cols.forEach((c) => (near(c.headH, 20, TOL, `cabecera ${c.lot} (alto)`), near(c.headC, c.tilesC, 1, `cabecera ${c.lot} centrada`), assert.ok(c.headB <= c.tilesT, `cabecera ${c.lot} encima`)));
  near(cols[2].l - cols[1].r, cols[1].l - cols[0].r, 1, "separación igual entre columnas");
  const [wall, scene] = [await S.rect("[data-testid=run-wall]"), await S.rect("[data-testid=run-scene-art]")];
  near(wall.x + wall.w / 2, scene.x + scene.w / 2, TOL, "muro centrado en la escena");
}

/** Franja (`.rail`): `height` px de alto, 6 px entre barras, una por lote en orden, relleno proporcional a las páginas. */
async function checkRail(height) {
  const bars = await page.evaluate(() =>
    [...document.querySelectorAll("[data-testid=run-rail] [data-lot]")].map((i) => {
      const [a, b] = [i.getBoundingClientRect(), i.querySelector("b").getBoundingClientRect()];
      return { lot: Number(i.dataset.lot), x: a.left, r: a.right, h: a.height, fill: b.height };
    }),
  );
  assert.deepEqual(bars.map((b) => b.lot), [1, 2, 3]);
  bars.forEach((b, i) => (near(b.h, height, TOL, `barra ${b.lot} (alto)`), near(b.fill, (S.PAGES[i] / 50) * height, 1, `relleno ∝ ${S.PAGES[i]} págs`)));
  bars.slice(1).forEach((b, i) => near(b.x - bars[i].r, 6, 0.5, `separación entre barras ${i + 1} y ${i + 2}`));
}

/** Cuadernillo sellado (`.bk`): 72 × 96 a 20 px del borde y 6 px del fondo del montón; sello, cinta y cuadernillo a ×1. */
async function checkBooklet(stack) {
  await page.getByTestId("run-booklet").waitFor();
  const seal = Object.fromEntries((await S.cssAnims(".run-stamp, .run-band-in, .run-pop-in")).map((a) => [a.name, a.duration]));
  assert.deepEqual(seal, { "run-stamp": 300, "run-band": 190, "run-pop": 260 }, "sello, cinta y cuadernillo a ×1 (lote 1)");
  // Medido con el cuadernillo ya asentado (su entrada escala de 0,7 a 1 en 260 ms).
  await sleep(350);
  const book = await S.rect("[data-testid=run-booklet]");
  [[book.w, 72, "cuadernillo ancho"], [book.h, 96, "cuadernillo alto"], [book.x - stack.x, 20, "cuadernillo: 20 px del borde"], [stack.b - book.b, 6, "cuadernillo: 6 px del fondo"]].forEach(([g, w, k]) => near(g, w, TOL, k));
}

/** Lista «Salida»: al pasar al lote 2 se reordena con FLIP (200 ms) y queda en curso, sellado, pendiente. */
async function checkFlip() {
  const flip = (await S.anims("rounded-lg border")).filter((a) => a.key);
  assert.ok(flip.some((a) => a.key === "2-1") && flip.some((a) => a.key === "1-1"), `FLIP de los lotes 1 y 2 (${flip.map((a) => a.key).join(",")})`);
  assert.ok(flip.every((a) => a.duration === 200), "FLIP de 200 ms");
  const order = await page.evaluate(() => [...document.querySelectorAll("ul[aria-label='Lotes de la unión'] > li")].map((l) => l.getAttribute("data-key")));
  assert.deepEqual(order, ["2-1", "1-1", "3-1"], "actividad: en curso, sellado, pendiente");
}

/** Lote 1 con sus tres documentos, a ritmo pausado (las hojas llegan al montón). */
async function mergeLotOne() {
  await S.progress({ phase: "analyze", pct: 0.02 });
  await S.progress({ phase: "group", pct: 0.05 });
  await S.progress({ phase: "merge", lot: 1, pct: 0.06 });
  for (const [done, pages] of [[1, 12], [2, 42], [3, 50]]) {
    await S.progress({ phase: "merge", lot: 1, pdfsDone: done, pagesDone: pages, pct: 0.06 + (pages / 136) * 0.8 });
    await sleep(450);
  }
}

const LOT_DOCS = [[[1, 12], [2, 42], [3, 50]], [[4, 95]], [[5, 115], [6, 120], [7, 136]]];
const START = [[0, 0], [3, 50], [4, 95]];
const SEALED = [[3, 50], [4, 95], [7, 136]];

/** Lote `li` (0..2) completo: arranque, una hoja por documento y sellado. En el último se miden mutaciones, fotogramas y ritmo. */
async function runLot(li) {
  await S.progress({ phase: "merge", lot: li + 1, pdfsDone: START[li][0], pagesDone: START[li][1], lotsSealed: li, pct: 0.1, outcomes: S.sealedUpTo(li) });
  await sleep(150);
  if (li === 2) await S.watchMutations();
  for (const [done, pages] of LOT_DOCS[li]) {
    await S.progress({ phase: "merge", lot: li + 1, pdfsDone: done, pagesDone: pages, lotsSealed: li, pct: 0.1 + (pages / 136) * 0.8, outcomes: S.sealedUpTo(li) });
    await sleep(li === 2 ? 60 : 400);
  }
  if (li === 2) await checkNoRenderPerFrame();
  const t = await S.now();
  await S.progress({ phase: "seal", lot: li + 1, pdfsDone: SEALED[li][0], pagesDone: SEALED[li][1], lotsSealed: li + 1, pct: 0.3 * (li + 1), outcomes: S.sealedUpTo(li + 1) });
  if (li < 2) await sleep(1000);
  return t;
}

/** Con las hojas del último lote aún volando, el DOM del panel fuera de los vuelos no cambia: la animación no pinta por React. */
async function checkNoRenderPerFrame() {
  const t = await S.now();
  const fr = S.fps(await S.frames(500));
  const late = await S.mutationsAfter(t + 20);
  note(`vuelos del lote 3: ${S.fmtFps(fr)}; mutaciones del panel fuera de los vuelos: ${late.length}`);
  assert.deepEqual(late, [], "ninguna mutación del panel mientras solo vuelan las hojas");
  if (RELEASE) assert.ok(1000 / fr.mean >= 58 && fr.p95 <= 20, `60 fps durante los vuelos (${S.fmtFps(fr)})`);
  assert.equal(await page.getByTestId("run-stage").evaluate((e) => e.style.getPropertyValue("--run-pace")), "1.7", "ritmo del último lote: ×1,7");
}

/** Duraciones registradas: hoja 180 → 106 ms; estela 26 → 15 ms; cuadernillo 260/193/153; onda 520/385/306; sello 176 al final. */
async function checkPacing() {
  const durations = async (cls) => (await S.anims(`(^|\\s)${cls}(\\s|$)`)).map((a) => a.duration);
  const [fly, books, shocks] = [await durations("run-fly"), await durations("run-flybk"), await durations("run-shock")];
  const trail = (await S.anims("(^|\\s)run-trail(\\s|$)")).map((a) => a.delay);
  note(`hojas: ${fly.join(", ")} ms · cuadernillos: ${books.join(", ")} ms · ondas de choque: ${shocks.join(", ")} ms`);
  assert.deepEqual([fly[0], fly.at(-1)], [180, 106], "hoja: 180 ms en el lote 1 y 106 ms en el último (+70 %)");
  assert.ok(fly.every((d, i) => i === 0 || d <= fly[i - 1]), "ninguna hoja vuela más despacio que la anterior");
  assert.deepEqual([trail.slice(0, 3), trail.slice(-3)], [[26, 52, 78], [15, 30, 45]], "estela: 26 ms a ×1 y 15 ms a ×1,7");
  assert.deepEqual(books, [260, 193, 153], "cuadernillo: 260, 193 y 153 ms");
  assert.deepEqual(shocks, [520, 385, 306], "onda de choque: 520, 385 y 306 ms");
}

/** «Guardar» (`.ck`): carpeta de 56 px, marcas de 20 px, 8 px entre filas; textos de lo que de verdad se escribe. */
async function checkSaveGeometry() {
  const tile = await S.rect("[data-testid=run-save] > span");
  near(tile.w, 56, TOL, "carpeta (ancho)");
  near(tile.h, 56, TOL, "carpeta (alto)");
  const rows = await S.rects("[data-testid=run-save] li");
  rows.slice(1).forEach((r, i) => near(r.y - rows[i].b, 8, 1, `separación entre verificaciones ${i + 1} y ${i + 2}`));
  (await S.rects("[data-testid=run-save] li > span:first-child")).forEach((m, i) => (near(m.w, 20, TOL, `marca ${i + 1}`), near(m.h, 20, TOL, `marca ${i + 1}`)));
  const text = await page.getByRole("list", { name: "Guardando resultados" }).innerText();
  assert.match(text, /Marcadores creados en cada lote[\s\S]*Originales movidos a la carpeta de procesados[\s\S]*Reporte de trazabilidad \(CSV\) guardado/);
}

describe("escena «uniendo» contra la referencia 02: geometría y tiempos (spec §11.2, spec I §3.11 (e))", { skip }, () => {
  it("Unir: fases, porcentaje, barra, tarjeta del lote, anillo, montón, hojas, cuadernillo, muro, franja y lista «Salida» con FLIP", async () => {
    await viewport(1200, 780);
    const spy = await S.startScripted();
    await mergeLotOne();
    await checkPhases();
    const stack = await checkCard();
    await checkWall();
    await checkRail(56);
    const t0 = await S.now();
    await S.progress({ phase: "seal", lot: 1, pdfsDone: 3, pagesDone: 50, lotsSealed: 1, pct: 0.35, outcomes: S.sealedUpTo(1) });
    await checkBooklet(stack);
    // Pausa tras sellar: el lote siguiente llega al instante pero la escena mantiene el sellado 700 ms (primer lote).
    await S.progress({ phase: "merge", lot: 2, pdfsDone: 3, pagesDone: 50, lotsSealed: 1, pct: 0.36, outcomes: S.sealedUpTo(1) });
    await page.locator("[data-testid=run-card] b", { hasText: "Lote 2" }).waitFor();
    const dwell = await S.markAfter(t0, 2, "Lote 2");
    note(`pausa tras sellar el lote 1: ${dwell.toFixed(0)} ms (referencia 700)`);
    near(dwell, 700, 120, "pausa tras sellar el lote 1 (ms)");
    await sleep(300);
    await checkFlip();
    await shot("307-escena-ref02-unir");
    await spy.stop();
    await S.finished();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 10000 });
  });

  it("aceleración progresiva hasta +70 %, verificaciones de «Guardar» enlazadas a las fases y cierre con insignia, contador y ola", async () => {
    await viewport(1200, 780);
    const spy = await S.startScripted();
    await S.progress({ phase: "group", pct: 0.05 });
    let t1 = 0;
    for (let li = 0; li < 3; li++) t1 = await runLot(li);
    // Pausa tras sellar el último lote: «save» llega al instante, pero el sellado se mantiene 700 / 1,7 = 412 ms.
    await page.locator(".run-stamp").waitFor();
    const stampMs = Math.round((await S.cssAnims(".run-stamp"))[0]?.duration);
    await S.closingPhase("save", 0.93);
    await page.getByTestId("run-save").waitFor();
    assert.equal(stampMs, 176, "sello del último lote: 300 / 1,7 = 176 ms");
    await checkPacing();
    const dwell = await S.markAfter(t1, 1, "save");
    note(`pausa tras sellar el último lote: ${dwell.toFixed(0)} ms (referencia 700 / 1,7 = 412)`);
    near(dwell, 412, 120, "pausa tras sellar el último lote (ms)");
    await checkSaveGeometry();
    assert.equal(await S.saveStates(), "lots:active originals:pending report:pending");
    await shot("308-escena-ref02-guardar");
    await S.closingPhase("originals", 0.95);
    await waitFor(async () => (await S.saveStates()) === "lots:done originals:active report:pending", "originales en curso");
    await S.closingPhase("reports", 0.98);
    await waitFor(async () => (await S.saveStates()) === "lots:done originals:done report:active", "reporte en curso");
    assert.match(await page.locator("#run-lot-line").innerText(), /escribiendo los reportes/, "la línea de estado anuncia la fase");
    await spy.stop();
    const t2 = await S.now();
    await S.finished();
    await page.locator("[data-testid=run-stage][data-closing=done]").waitFor();
    const closingFrames = S.frames(700);
    await sleep(60);
    await checkCelebration();
    await waitFor(async () => (await page.getByTestId("run-big-lots").getAttribute("data-value")) === "3", "el contador llega a 3 lotes");
    assert.match(await page.getByTestId("run-done").innerText(), /lotes unidos y guardados en tu carpeta de destino/);
    // Captura inmediata (sin la espera de `shot`): la celebración dura 1 300 ms y luego llega el resultado.
    await page.screenshot({ path: path.join(SHOTS, "309-escena-ref02-cierre.png") });
    const fc = S.fps(await closingFrames);
    note(`cierre: ${S.fmtFps(fc)}`);
    if (RELEASE) assert.ok(1000 / fc.mean >= 58 && fc.p95 <= 20, `60 fps en el cierre (${S.fmtFps(fc)})`);
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 5000 });
    await checkClosingTimes(t2);
  });

  it("movimiento reducido (720×560): sin vuelos ni animaciones, mismo contenido (verificaciones, cierre con el total) y sin scroll global", async () => {
    await viewport(720, 560);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const spy = await S.startScripted();
    for (let li = 0; li < 3; li++) {
      await S.progress({ phase: "merge", lot: li + 1, pdfsDone: LOT_DOCS[li][0][0], pagesDone: LOT_DOCS[li][0][1], lotsSealed: li, pct: 0.3 * li, outcomes: S.sealedUpTo(li) });
      await sleep(250);
      await S.progress({ phase: "seal", lot: li + 1, pdfsDone: SEALED[li][0], pagesDone: SEALED[li][1], lotsSealed: li + 1, pct: 0.3 * (li + 1), outcomes: S.sealedUpTo(li + 1) });
      await sleep(250);
      assert.deepEqual(await S.runningInPanel(), [], `ninguna animación en curso en el panel (lote ${li + 1})`);
    }
    await checkRail(40);
    await S.closingPhase("save", 0.93);
    await page.getByTestId("run-save").waitFor();
    assert.match(await page.getByRole("list", { name: "Guardando resultados" }).innerText(), /Marcadores creados en cada lote[\s\S]*en curso/);
    assert.deepEqual(await S.runningInPanel(), [], "«Guardar» sin animaciones");
    await S.closingPhase("reports", 0.98);
    await spy.stop();
    await S.finished();
    await page.locator("[data-testid=run-stage][data-closing=done]").waitFor();
    assert.equal(await page.getByTestId("run-big-lots").getAttribute("data-value"), "3", "el total aparece al instante, sin contar");
    assert.deepEqual(await S.runningInPanel(), [], "cierre sin animaciones (ni insignia, ni anillos, ni ola)");
    const sc = await pageScroll();
    assert.ok(sc.sh <= sc.ch && sc.sw <= sc.cw, "sin scroll global en 720×560");
    assert.equal((await S.anims("run-(fly|trail|flybk|trailbk|rip|shock)")).length, 0, "ningún vuelo ni onda con movimiento reducido");
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 5000 });
  });
});
