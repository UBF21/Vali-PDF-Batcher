// Spec I §3.1 (P1): arrastre de filas con el ratón REAL (`page.mouse` sobre el asa), con el teclado, con la selección múltiple, con 500
// documentos virtualizados (auto-desplazamiento) y con las piezas del modo dividir; Esc cancela; el orden se recuerda en `memory.json`
// y vuelve al añadir los mismos archivos tras recargar. No usa el corpus: los PDF son sintéticos (el arrastre no depende del contenido).
// Los 55 fps de 500 filas se asertan solo con el build de producción (`E2E_RELEASE=1`, requiere `target/release`); en depuración
// (React en modo desarrollo) se mide y se anota, sin umbral.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, drop, joinButton, makeInput, menuButton, page, RELEASE_EXE, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { lotFiles, outline } from "./lote-b.mjs";

const RELEASE = process.env.E2E_RELEASE === "1" && fs.existsSync(RELEASE_EXE);
useApp(RELEASE ? { exe: RELEASE_EXE } : {});

const base = (p) => p.split(/[\\/]/).pop().replace(/#.*$/, "");
/** Nombres de los documentos de las filas pintadas, en orden (con piezas, una entrada por pieza). */
const order = () => page.locator("li[data-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-path")));
const names = async () => (await order()).map(base);
const small = (n, pages = 3) => Array.from({ length: n }, (_, i) => ({ name: `n${i + 1}.pdf`, pages }));
const handleOf = (name) => page.getByRole("button", { name: `Arrastrar para reordenar «${name}»` }).first();
/** Primera fila del documento: con el modo dividir el `data-path` de cada pieza lleva detrás `#desde-hasta`. */
const rowOf = (name) => page.locator(`li[data-row][data-path$="${name}"], li[data-row][data-path*="${name}#"]`).first();
const live = () => page.locator("[data-drag-live]").first();
const memory = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "memory.json"), "utf8"));
/** Filas que caben seguro en la ventana: por encima, la lista virtualizada no las pinta todas. */
const VISIBLE = 10;

/** Ratón real: pulsa el asa de una fila y devuelve la caja del asa. */
async function grab(name) {
  // Como una persona: antes de agarrar la fila la desplaza a la vista (con varios lotes la última puede quedar bajo el borde).
  await handleOf(name).scrollIntoViewIfNeeded();
  const b = await handleOf(name).boundingBox();
  assert.ok(b, `el asa de ${name} está a la vista`);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  return b;
}
/** Lleva el puntero al borde superior (before) o inferior (after) de la fila de `name` en varios pasos, como una mano. */
async function hover(name, where = "before", steps = 12) {
  const r = await rowOf(name).boundingBox();
  assert.ok(r, `la fila de ${name} está a la vista`);
  await page.mouse.move(r.x + r.width / 2, where === "before" ? r.y + 6 : r.y + r.height - 6, { steps });
}
/** Arrastra el asa de `from` hasta antes (o después) de `to` y suelta. */
async function dragTo(from, to, where = "before") {
  await grab(from);
  await hover(to, where);
  await page.mouse.up();
}
const loadManual = async (files, settings = {}) => {
  await resetApp({ order: "manual", ...settings });
  await drop(files);
  // Con muchas filas la lista se virtualiza y solo se pintan las que caben: se espera la primera; con pocas, todas.
  const painted = files.length > VISIBLE ? files.slice(0, 1) : files;
  for (const f of painted) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
};
const listen = () =>
  page.evaluate(async () => {
    window.__dnd = [];
    const I = window.__TAURI_INTERNALS__;
    for (const event of ["tauri://drag-enter", "tauri://drag-over", "tauri://drag-drop"]) {
      const handler = I.transformCallback(() => window.__dnd.push(event));
      await I.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
    }
  });

describe("orden manual: arrastre de filas (spec I §3.1)", () => {
  it("(a) arrastrar la fila 5 a la 2 con el ratón reordena, no dispara el «soltar archivos» y el PDF unido sigue ese orden", async () => {
    const files = makeInput(small(6));
    await loadManual(files);
    assert.deepEqual(await names(), ["n1.pdf", "n2.pdf", "n3.pdf", "n4.pdf", "n5.pdf", "n6.pdf"]);
    await listen();
    await grab("n5.pdf");
    await hover("n2.pdf", "before");
    await page.locator("[data-drop-line]").waitFor();
    await page.locator("[data-drag-ghost]").waitFor();
    await shot("208-arrastre-filas");
    await page.mouse.up();
    await waitFor(async () => (await names()).join() === ["n1", "n5", "n2", "n3", "n4", "n6"].map((n) => `${n}.pdf`).join(), "n5 queda en la posición 2");
    assert.equal(await page.locator("[data-drop-line]").count(), 0, "la línea desaparece al soltar");
    assert.equal(await page.locator("[data-drag-ghost]").count(), 0, "la fila fantasma también");
    assert.match((await live().textContent()) ?? "", /«n5.pdf» movido a la posición 2 de 6\./);
    assert.deepEqual(await page.evaluate(() => window.__dnd), [], "arrastrar filas no dispara los eventos de soltar archivos de Tauri (criterio e)");

    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const [lot] = lotFiles();
    assert.deepEqual(outline(path.join(DEST, lot)).map((o) => o.title), ["n1", "n5", "n2", "n3", "n4", "n6"], "los marcadores del PDF unido van en el orden arrastrado");
  });

  it("(c) el orden queda en memory.json y, tras recargar, al añadir los mismos archivos con el orden manual entran en ese orden", async () => {
    const files = makeInput(small(5));
    await loadManual(files);
    await dragTo("n4.pdf", "n1.pdf", "before");
    await waitFor(async () => (await names())[0] === "n4.pdf", "n4 sube a la primera posición");
    await waitFor(() => fs.existsSync(path.join(APPDATA, "memory.json")), "se guarda memory.json");
    const saved = memory();
    assert.equal(saved.schemaVersion, 1);
    assert.equal(Object.keys(saved.manualOrder).length, 5, "una entrada por documento (ruta normalizada y posición, nada más)");
    assert.ok(Object.keys(saved.manualOrder).every((k) => k === k.toLowerCase() && !k.includes("\\")), "claves normalizadas");

    // «Cerrar y reabrir»: se recarga la ventana (estado de React nuevo) conservando los archivos de datos.
    await page.reload();
    await page.getByText(/Arrastra tus PDFs o una carpeta/).first().waitFor({ timeout: 60000 });
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    assert.deepEqual(await names(), ["n4.pdf", "n1.pdf", "n2.pdf", "n3.pdf", "n5.pdf"], "el orden recordado se aplica al volver a añadirlos");
    // Un archivo nuevo entra al final.
    const [extra] = makeInput([{ name: "nuevo.pdf", pages: 2 }]);
    await drop([extra]);
    await page.getByText("nuevo.pdf", { exact: true }).waitFor();
    assert.equal((await names()).at(-1), "nuevo.pdf");
  });

  it("«Olvidar el orden manual» (Ajustes) pide confirmación y vacía memory.json", async () => {
    const files = makeInput(small(3));
    await loadManual(files);
    await dragTo("n3.pdf", "n1.pdf", "before");
    await waitFor(() => fs.existsSync(path.join(APPDATA, "memory.json")) && Object.keys(memory().manualOrder).length === 3, "memoria guardada");
    await menuButton("Ajustes").click();
    await page.getByRole("button", { name: "Olvidar el orden manual" }).click();
    await page.getByText("¿Olvidar el orden manual?").waitFor();
    await page.getByRole("button", { name: "Conservar" }).click();
    assert.equal(Object.keys(memory().manualOrder).length, 3, "«Conservar» no borra nada");
    await page.getByRole("button", { name: "Olvidar el orden manual" }).click();
    await page.getByRole("button", { name: "Olvidar", exact: true }).click();
    await waitFor(() => Object.keys(memory().manualOrder).length === 0, "la memoria queda vacía");
  });

  it("Esc cancela el arrastre en curso: nada se mueve y el lector oye «Movimiento cancelado.»", async () => {
    const files = makeInput(small(5));
    await loadManual(files);
    await grab("n4.pdf");
    await hover("n1.pdf", "before");
    await page.locator("[data-drop-line]").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("[data-drop-line]").count(), 0);
    await page.mouse.up();
    assert.deepEqual(await names(), ["n1.pdf", "n2.pdf", "n3.pdf", "n4.pdf", "n5.pdf"]);
    assert.equal(await live().textContent(), "Movimiento cancelado.");
  });

  it("soltar fuera de la lista (sobre el panel de reglas) cancela; un clic sin mover no es un arrastre", async () => {
    const files = makeInput(small(4));
    await loadManual(files);
    const b = await grab("n2.pdf");
    await page.mouse.move(b.x + 3, b.y + 3, { steps: 4 });
    await page.mouse.move(2, 2, { steps: 10 });
    await page.mouse.up();
    assert.deepEqual(await names(), ["n1.pdf", "n2.pdf", "n3.pdf", "n4.pdf"]);
    assert.equal(await live().textContent(), "Movimiento cancelado.");
    await grab("n3.pdf");
    await page.mouse.up();
    assert.equal(await page.locator("[data-drop-line]").count(), 0);
    assert.deepEqual(await names(), ["n1.pdf", "n2.pdf", "n3.pdf", "n4.pdf"]);
  });

  it("(b) con el teclado: Espacio, ↑↑↑, Espacio produce el mismo resultado y el lector recibe la posición en aria-live", async () => {
    const files = makeInput(small(6));
    await loadManual(files);
    await handleOf("n5.pdf").focus();
    await page.keyboard.press("Space");
    assert.match((await live().textContent()) ?? "", /«n5.pdf» levantado\. Usa las flechas/);
    assert.equal(await handleOf("n5.pdf").getAttribute("aria-pressed"), "true");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
    assert.match((await live().textContent()) ?? "", /«n5.pdf» movido a la posición 2 de 6\./);
    assert.equal(await live().getAttribute("aria-live"), "assertive");
    await page.keyboard.press("Space");
    await waitFor(async () => (await names()).join() === ["n1", "n5", "n2", "n3", "n4", "n6"].map((n) => `${n}.pdf`).join(), "mismo resultado que con el ratón");
    // El foco vuelve a la fila movida.
    await waitFor(() => page.evaluate(() => document.activeElement?.getAttribute("data-path")?.endsWith("n5.pdf")), "el foco sigue a la fila");
  });

  it("la selección múltiple se mueve como bloque y conserva su orden relativo", async () => {
    const files = makeInput(small(6));
    await loadManual(files);
    await page.getByRole("checkbox", { name: "Seleccionar n2.pdf" }).click();
    await page.getByRole("checkbox", { name: "Seleccionar n3.pdf" }).click();
    await dragTo("n3.pdf", "n6.pdf", "before");
    await waitFor(async () => (await names()).join() === ["n1", "n4", "n5", "n2", "n3", "n6"].map((n) => `${n}.pdf`).join(), "n2 y n3 se mueven juntos");
  });

  it("con otro criterio de orden no hay asas", async () => {
    const files = makeInput(small(3));
    await resetApp({ order: "natural" });
    await drop(files);
    await page.getByText("n1.pdf", { exact: true }).first().waitFor();
    assert.equal(await page.locator("[data-drag-handle]").count(), 0);
  });

  it("en la vista Miniaturas también hay asas y se arrastra una tarjeta delante de otra", async () => {
    const files = makeInput(small(5));
    await loadManual(files, { view: "thumbs" });
    const card = (n) => page.locator(`[data-row][data-path$="${n}"]`).first();
    await card("n4.pdf").hover();
    const handle = handleOf("n4.pdf");
    const b = await handle.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    // Las tarjetas miden ~350 px: n2 (fila de arriba) queda fuera de la vista con n4 a la vista. Como una mano, se lleva la tarjeta al
    // borde superior de la lista para que se desplace hasta que n2 se vea entera, y luego se suelta sobre su mitad izquierda.
    const viewport = page.locator('[data-slot="scroll-area-viewport"]:has([data-row-list])').first();
    const vp = await viewport.boundingBox();
    await page.mouse.move(vp.x + vp.width / 2, vp.y + 8, { steps: 12 });
    await waitFor(async () => (await viewport.evaluate((el) => el.scrollTop)) === 0, "la lista sube hasta arriba");
    assert.ok(((await card("n2.pdf").boundingBox())?.y ?? -1) >= vp.y, "n2 se ve entera");
    const t = await card("n2.pdf").boundingBox();
    await page.mouse.move(t.x + 10, t.y + t.height / 2, { steps: 12 });
    await page.locator("[data-drop-line]").waitFor();
    await page.mouse.up();
    await waitFor(async () => (await names()).join() === ["n1", "n4", "n2", "n3", "n5"].map((n) => `${n}.pdf`).join(), "la tarjeta n4 queda delante de n2");
  });

  it("con el modo dividir las piezas de un documento se mueven como un solo bloque", async () => {
    const [x, grande, y, z] = makeInput([{ name: "x.pdf", pages: 5 }, { name: "grande.pdf", pages: 120 }, { name: "y.pdf", pages: 5 }, { name: "z.pdf", pages: 5 }]);
    await resetApp({ order: "manual", splitOversized: true, splitAck: true, maxPages: 50, maxBytes: null, slackPercent: 0 });
    await drop([x, grande, y, z]);
    await page.getByText("Pieza 3/3 · págs 81–120 de 120").waitFor();
    // Archivos nuevos con el orden manual: entran ordenados por ruta (así los entrega `expand_paths`), no en el orden en que se soltaron.
    assert.deepEqual(await names(), ["grande.pdf", "grande.pdf", "grande.pdf", "x.pdf", "y.pdf", "z.pdf"]);
    // Arrastrar z delante del bloque de piezas: cae antes de la primera pieza.
    await dragTo("z.pdf", "grande.pdf", "before");
    await waitFor(async () => (await names()).join() === ["z", "grande", "grande", "grande", "x", "y"].map((n) => `${n}.pdf`).join(), "z entra antes del bloque");
    // Arrastrar una pieza intermedia mueve el documento entero.
    const piece2 = page.locator("li[data-piece-row] [data-drag-handle]").nth(1);
    await piece2.scrollIntoViewIfNeeded();
    const b = await piece2.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await hover("z.pdf", "before");
    await page.mouse.up();
    await waitFor(async () => (await names()).join() === ["grande", "grande", "grande", "z", "x", "y"].map((n) => `${n}.pdf`).join(), "las tres piezas se mueven juntas al principio");
    assert.deepEqual((await order()).slice(0, 3).map((p) => p.split("#")[1]), ["1-40", "41-80", "81-120"], "las piezas conservan su orden interno");
    assert.match((await live().textContent()) ?? "", /«grande\.pdf» movido a la posición 1 de 4\./, "se anuncia el documento, no una de sus piezas");
  });
});

describe("orden manual: 500 documentos virtualizados", () => {
  const N = 500;
  const VIEWPORT = '[data-slot="scroll-area-viewport"]:has([data-row-list])';
  const scrollTop = () => page.evaluate((s) => document.querySelector(s).scrollTop, VIEWPORT);
  const painted = () => page.locator("[data-row-list][data-virtual] [data-row]").count();
  const name = (i) => `f${String(i).padStart(3, "0")}.pdf`;

  it("arrastrar junto al borde inferior desplaza la lista y el destino sale de la posición lógica; ≥ 55 fps en producción", async () => {
    const files = makeInput(Array.from({ length: N }, (_, i) => ({ name: name(i), pages: 1 })));
    await loadManual(files);
    await page.locator("[data-row-list][data-virtual]").waitFor();
    assert.ok((await painted()) < 100, "solo se pintan unas decenas de filas");
    const vp = await page.locator(VIEWPORT).first().boundingBox();

    // Mide los fotogramas de la página mientras se arrastra.
    await page.evaluate(() => {
      window.__frames = [];
      let last = performance.now();
      const tick = (t) => {
        window.__frames.push(t - last);
        last = t;
        window.__raf = requestAnimationFrame(tick);
      };
      window.__raf = requestAnimationFrame(tick);
    });
    await grab(name(0));
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2, { steps: 20 });
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height - 6, { steps: 20 });
    await waitFor(async () => (await scrollTop()) > 600, "el borde inferior desplaza la lista", 8000);
    await sleep(500);
    assert.ok((await painted()) < 100, "sigue virtualizada mientras se arrastra");
    assert.ok((await page.locator("[data-drop-line]").count()) <= 1);
    // Se suelta sobre la fila que quede a mitad de la zona visible.
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2, { steps: 15 });
    const target = await page.evaluate(
      ([x, y]) => {
        const el = document.elementsFromPoint(x, y).find((e) => e.matches("li[data-row]"));
        const r = el.getBoundingClientRect();
        return { path: el.getAttribute("data-path"), top: r.top, left: r.left, width: r.width };
      },
      [vp.x + vp.width / 2, vp.y + vp.height / 2],
    );
    await page.mouse.move(target.left + target.width / 2, target.top + 4, { steps: 4 });
    const frames = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf);
      return window.__frames.slice(2);
    });
    await page.mouse.up();
    const mean = frames.reduce((a, b) => a + b, 0) / frames.length;
    process.stdout.write(`  arrastre con ${N} filas: ${frames.length} fotogramas, media ${mean.toFixed(1)} ms (${(1000 / mean).toFixed(1)} fps)${RELEASE ? "" : " [depuración: sin umbral]"}\n`);
    if (RELEASE) assert.ok(1000 / mean >= 55, `≥ 55 fps con ${N} filas: ${(1000 / mean).toFixed(1)}`);

    // Al soltar, f000 deja de ser la fila levantada (que se mantenía pintada) y pasa a pintarse en su sitio nuevo tras el repintado.
    const now = await waitFor(async () => {
      const n = await names();
      return n.includes(name(0)) ? n : null;
    }, "f000 se pinta en su sitio nuevo");
    const at = now.indexOf(name(0));
    assert.ok(at > 5, `f000 ya no está arriba (${at})`);
    assert.equal(now[at + 1], base(target.path), "f000 quedó justo delante de la fila sobre la que se soltó");
    await waitFor(() => fs.existsSync(path.join(APPDATA, "memory.json")), "se guarda memory.json");
    assert.equal(Object.keys(memory().manualOrder).length, N);
  });

  it("la fila levantada con el teclado no se desmonta aunque la lista se desplace lejos de ella", async () => {
    const files = makeInput(Array.from({ length: N }, (_, i) => ({ name: name(i), pages: 1 })));
    await loadManual(files);
    await page.locator("[data-row-list][data-virtual]").waitFor();
    await handleOf(name(0)).focus();
    await page.keyboard.press("Space");
    await page.evaluate((s) => { document.querySelector(s).scrollTop = 12000; }, VIEWPORT);
    await waitFor(async () => (await page.locator(`li[data-row][data-path$="${name(230)}"]`).count()) > 0, "la lista se desplazó");
    assert.equal(await page.locator(`li[data-row][data-path$="${name(0)}"]`).count(), 1, "la fila levantada sigue pintada");
    await page.keyboard.press("Escape");
    await waitFor(async () => (await page.locator(`li[data-row][data-path$="${name(0)}"]`).count()) === 0, "al cancelar vuelve a poder desmontarse");
  });
});
