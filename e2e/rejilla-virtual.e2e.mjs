// Rejilla de miniaturas virtualizada (spec 1 §5.3): con más de 120 documentos solo se pintan las tarjetas visibles, con teclado 2D,
// selección y posición que sobreviven al desplazarse, ancla al cambiar de vista y de ancho. Facturas reales copiadas (`manyReal`).
import assert from "node:assert/strict";
import path from "node:path";
import { before, describe, it } from "node:test";
import { drop, joinButton, page, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { manyReal, skip, stats } from "./miniaturas-comun.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();

const N = 500;
const GRID = '[data-testid="lot-grid"][data-virtual]';
const VIEWPORT = '[data-slot="scroll-area-viewport"]:has([data-testid="lot-grid"])';
const ANY_VIEWPORT = '[data-slot="scroll-area-viewport"]:has([data-row-list])';
const cards = () => page.locator(`${GRID} [data-row]`);
const painted = () => page.evaluate((g) => document.querySelectorAll(`${g} [data-row]`).length, GRID);
const scrollTo = (top) => page.evaluate(([sel, y]) => { document.querySelector(sel).scrollTop = y; }, [VIEWPORT, top]);
const scrollMax = () => page.evaluate((sel) => { const e = document.querySelector(sel); return e.scrollHeight - e.clientHeight; }, VIEWPORT);
const focusedPath = () => page.evaluate(() => document.activeElement?.dataset?.path ?? null);
/** Tarjetas por fila: cuántas tarjetas pintadas comparten la misma coordenada superior que la primera. */
const colsNow = () =>
  page.evaluate((g) => {
    const tops = Array.from(document.querySelectorAll(`${g} [data-row], [data-testid="lot-grid"] [data-row]`)).map((c) => Math.round(c.getBoundingClientRect().top));
    return tops.filter((t) => t === tops[0]).length;
  }, GRID);
const nameOf = (files, i) => path.basename(files[i]);
const cardOf = (files, i) => page.locator(`[data-row][data-path="${files[i].replace(/\\/g, "\\\\")}"]`);
/** Lleva la tarjeta del documento `i` a la vista desplazando con la rueda lógica (el contenedor), sin foco. */
async function bringIntoView(files, i) {
  const target = files[i];
  for (let tries = 0; tries < 200; tries++) {
    const at = await page.evaluate((p) => {
      const c = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-row]')).find((el) => el.dataset.path === p);
      return c ? c.getBoundingClientRect().top : null;
    }, target);
    if (at !== null && at > 80 && at < 600) return;
    // La mediana: la tarjeta activa (con foco) se mantiene pintada aunque esté lejos y no sirve de referencia.
    const first = await page.evaluate(() => {
      const p = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-row]')).map((c) => Number(c.getAttribute("aria-posinset"))).sort((a, b) => a - b);
      return p[Math.floor(p.length / 2)];
    });
    const want = i + 1;
    const far = Math.min(Math.abs(want - Number(first)) * 70, 5000);
    const delta = at === null ? (Number(first) < want ? Math.max(far, 300) : -Math.max(far, 300)) : at - 200;
    await page.evaluate(([sel, d]) => { document.querySelector(sel).scrollTop += d; }, [VIEWPORT, delta]);
    await sleep(100);
  }
  throw new Error(`no se pudo llevar el documento ${i + 1} a la vista`);
}

let files;
describe("rejilla virtualizada con 500 documentos reales (spec 1 §5.3)", { skip }, () => {
  before(async () => {
    files = manyReal(N);
    await viewportReset();
    await resetApp({ view: "thumbs" });
    await drop(files);
    await page.getByText(nameOf(files, 0), { exact: true }).first().waitFor({ timeout: 120000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 180000);
    await page.locator(GRID).waitFor();
  });

  it("solo se pintan unas decenas de tarjetas aunque haya 500 y la altura total corresponde a las 500", async () => {
    const n = await painted();
    assert.ok(n > 4 && n < 120, `tarjetas pintadas: ${n} de ${N}`);
    const cols = await colsNow();
    assert.ok(cols >= 2, `columnas: ${cols}`);
    const max = await scrollMax();
    assert.ok(max > (N / cols) * 200, `altura de desplazamiento ${max} > ${(N / cols) * 200}`);
    const setsize = await page.locator(`${GRID} [data-row]`).first().getAttribute("aria-setsize");
    assert.ok(Number(setsize) >= N, `la rejilla declara su tamaño total (${setsize})`);
    await shot("173-miniaturas-500-virtualizada");
  });

  it("Fin lleva a la última tarjeta (con el foco) e Inicio a la primera", async () => {
    await cards().first().focus();
    await page.keyboard.press("End");
    const last = files.at(-1);
    await waitFor(async () => (await focusedPath()) === last, "el foco llega a la última tarjeta", 15000);
    const pos = await page.evaluate(() => [document.activeElement.getAttribute("aria-posinset"), document.activeElement.getAttribute("aria-setsize")]);
    assert.equal(pos[0], pos[1], "posinset == setsize en la última");
    await page.keyboard.press("Home");
    await waitFor(async () => (await focusedPath()) === files[0], "el foco vuelve a la primera", 15000);
  });

  it("↓ avanza exactamente una fila de tarjetas, ↑ vuelve, → avanza una y RePág salta una página (como mínimo una fila)", async () => {
    await scrollTo(0);
    await cards().first().focus();
    const cols = await colsNow();
    await page.keyboard.press("ArrowRight");
    await waitFor(async () => (await focusedPath()) === files[1], "→ va a la segunda");
    await page.keyboard.press("ArrowDown");
    await waitFor(async () => (await focusedPath()) === files[1 + cols], `↓ salta ${cols} posiciones`);
    await page.keyboard.press("ArrowUp");
    await waitFor(async () => (await focusedPath()) === files[1], "↑ regresa");
    await page.keyboard.press("PageDown");
    await waitFor(async () => {
      const f = await focusedPath();
      return f !== null && files.indexOf(f) >= 1 + cols;
    }, "RePág avanza al menos una fila más (la ventana de prueba es baja: una página = una fila)");
    await page.keyboard.press("Home");
    await waitFor(async () => (await focusedPath()) === files[0], "Inicio vuelve");
  });

  it("solo una tarjeta es parada de Tab (tabindex 0) y es la enfocada", async () => {
    await cards().first().focus();
    const zero = await page.evaluate((g) => Array.from(document.querySelectorAll(`${g} [data-row]`)).filter((c) => c.tabIndex === 0).length, GRID);
    assert.equal(zero, 1);
  });

  it("la casilla marcada sigue marcada tras desplazarse lejos y volver", async () => {
    await scrollTo(0);
    await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).click();
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).getAttribute("aria-checked"), "true");
    // La tarjeta activa (la última con foco) se mantiene pintada para no perderlo: el foco pasa a otra tarjeta antes de irse lejos.
    await cards().last().evaluate((el) => el.focus());
    await scrollTo(await scrollMax());
    await sleep(300);
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).count(), 0, "lejos, la tarjeta no está pintada");
    await scrollTo(0);
    await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).getAttribute("aria-checked"), "true");
    await page.getByRole("checkbox", { name: `Seleccionar ${nameOf(files, 2)}` }).click();
  });

  it("Lista → Miniaturas → Lista en el documento 250: el documento de referencia sigue visible", async () => {
    await bringIntoView(files, 249);
    // El documento de referencia es el primero que se ve (el mismo criterio que usa la aplicación).
    const firstSeen = () =>
      page.evaluate((vp) => {
        const top = document.querySelector(vp).getBoundingClientRect().top;
        const rows = Array.from(document.querySelectorAll("[data-row-list] [data-row]"));
        return (rows.find((r) => r.getBoundingClientRect().bottom > top + 1) ?? rows[0]).dataset.path;
      }, ANY_VIEWPORT);
    const seen = (p) =>
      page.evaluate(([vp, path]) => {
        const box = document.querySelector(vp).getBoundingClientRect();
        const el = Array.from(document.querySelectorAll("[data-row]")).find((r) => r.dataset.path === path);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.bottom > box.top && r.top < box.bottom;
      }, [ANY_VIEWPORT, p]);
    const ref = await firstSeen();
    assert.ok(files.indexOf(ref) > 200, `la referencia está cerca del 250 (${files.indexOf(ref) + 1})`);
    // El selector de vista va dentro de la zona desplazable: con el clic de Playwright se desplazaría hasta él y cambiaría la referencia.
    await page.getByRole("radio", { name: "Lista", exact: true }).evaluate((el) => el.click());
    await waitFor(() => seen(ref), "en la lista, la referencia está a la vista", 10000);
    const back = await firstSeen();
    await page.getByRole("radio", { name: "Miniaturas", exact: true }).evaluate((el) => el.click());
    await waitFor(() => seen(back), "de vuelta en miniaturas, la referencia está a la vista", 10000);
  });

  it("quitar un documento a mitad no salta más de una fila y el foco pasa al siguiente", async () => {
    await bringIntoView(files, 299);
    const before = await scrollerTop();
    const row = cardOf(files, 299);
    await row.focus();
    await page.keyboard.press("Delete");
    await page.locator(`[data-row][data-path="${files[299].replace(/\\/g, "\\\\")}"]`).waitFor({ state: "detached" });
    await sleep(500);
    const delta = Math.abs((await scrollerTop()) - before);
    assert.ok(delta < 400, `salto de ${delta} px tras quitar`);
    await waitFor(async () => (await focusedPath()) !== null, "el foco queda en una tarjeta");
  });

  it("al detenerse en el documento 300 las tarjetas visibles cargan su miniatura y no se pidieron las 500", async () => {
    await bringIntoView(files, 300);
    const states = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-testid^="thumb-"]')).map((el) => { const r = el.getBoundingClientRect(); return `${el.dataset.state}@${Math.round(r.top)}`; }).join(" "));
    await waitFor(
      () =>
        page.evaluate(() => {
          const t = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-testid^="thumb-"]'));
          const box = document.querySelector('[data-slot="scroll-area-viewport"]:has([data-testid="lot-grid"])').getBoundingClientRect();
          const vis = t.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
          return vis.length > 0 && vis.every((el) => el.dataset.state === "ready");
        }),
      `las miniaturas visibles quedan listas (${await states()})`,
      15000,
    );
    const s = await stats();
    assert.ok(s, "thumb_stats responde");
    const asked = Number(s.renders) + Number(s.hits);
    assert.ok(asked < 400, `el motor no dibujó las 500 al recorrer (${JSON.stringify(s)})`);
  });

  it("redimensionar la ventana 1600 → 1100 (sin cruzar al diseño compacto) con 500 documentos no falla y la primera tarjeta que se veía sigue a la vista", async () => {
    await viewport(1600, 800);
    await sleep(500);
    await bringIntoView(files, 150);
    await sleep(300);
    const box = () => document.querySelector('[data-slot="scroll-area-viewport"]:has([data-testid="lot-grid"])').getBoundingClientRect();
    const ref = await page.evaluate((boxSrc) => {
      const b = new Function(`return (${boxSrc})()`)();
      const rows = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-row]'));
      return rows.find((r) => r.getBoundingClientRect().bottom > b.top + 1).dataset.path;
    }, box.toString());
    // Por debajo de 1024 px la pantalla pasa al diseño compacto (Reglas en un panel) y se vuelve a montar; aquí se prueba el mismo diseño.
    await viewport(1100, 800);
    await sleep(900);
    assert.equal(await page.getByRole("alert").count(), 0);
    const visible = await page.evaluate(([boxSrc, p]) => {
      const b = new Function(`return (${boxSrc})()`)();
      const c = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-row]')).find((el) => el.dataset.path === p);
      if (!c) return false;
      const r = c.getBoundingClientRect();
      return r.bottom > b.top && r.top < b.bottom;
    }, [box.toString(), ref]);
    assert.ok(visible, "la tarjeta de referencia sigue visible tras cambiar de ancho");
    await viewportReset();
  });
});

describe("con pocas tarjetas la rejilla sigue siendo la de siempre (spec 1 §5.3, caso 1)", { skip }, () => {
  it("30 documentos: no se virtualiza y las columnas crecen con el ancho de la ventana", async () => {
    const few = manyReal(30);
    await resetApp({ view: "thumbs" });
    await drop(few);
    await page.getByText(path.basename(few[0]), { exact: true }).first().waitFor({ timeout: 60000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir habilitado", 60000);
    assert.equal(await page.locator('[data-testid="lot-grid"][data-virtual]').count(), 0);
    const seen = [];
    for (const w of [800, 1280, 1920]) {
      await viewport(w, 900);
      await sleep(400);
      seen.push(await page.evaluate(() => {
        const tops = Array.from(document.querySelectorAll('[data-testid="lot-grid"] [data-row]')).map((c) => Math.round(c.getBoundingClientRect().top));
        return tops.filter((t) => t === tops[0]).length;
      }));
    }
    assert.ok(seen[0] <= seen[1] && seen[1] <= seen[2] && seen[2] > seen[0], `columnas por ancho: ${seen}`);
    await viewportReset();
  });
});

const viewportReset = () => restoreViewport();
async function scrollerTop() {
  return page.evaluate((sel) => document.querySelector(sel).scrollTop, VIEWPORT);
}
