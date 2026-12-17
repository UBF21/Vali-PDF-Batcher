// Escena «uniendo» (referencia 02-animacion-proceso-v2), gráfica de distribución, truncado del Select y ventana pequeña,
// todo en la ventana real con facturas reales. La unión se detiene con «Pausar» (la pausa se aplica entre lotes) para
// poder medir la escena con el progreso real congelado.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { joinButton, page, resetApp, shot, sleep, useApp, waitFor, corpusPdfs } from "./harness.mjs";
import { lowContrast } from "./contraste.mjs";
import { loadMany, loadReal, pageScroll, restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const TOTAL = 30;

/** Carga TOTAL facturas con un documento por lote, une y se detiene con la unión pausada a mitad. */
async function pausedMidRun() {
  await loadMany(TOTAL);
  await page.getByLabel("Máx. páginas por lote").fill("1");
  await page.getByText(new RegExp(`Lote ${TOTAL} ·`)).waitFor();
  await joinButton().click();
  await page.getByRole("button", { name: "Pausar" }).click();
  await page.getByText(/En pausa/).waitFor();
  await sleep(1200);
}

const stage = () => page.getByTestId("run-stage");
const count = (sel) => page.locator(sel).count();
const watchFlights = (pattern) =>
  page.evaluate((src) => {
    window.__flights = 0;
    const re = new RegExp(src);
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => re.test(String(n.className ?? "")) && window.__flights++))).observe(document.body, { subtree: true, childList: true });
  }, pattern);
/** Anota qué lotes llegaron a pintarse sellados (cuadernillo) y cuántas veces el anillo mostró «1 / 1 págs». */
const watchSealed = () =>
  page.evaluate(() => {
    window.__sealedLots = new Set();
    window.__ringDone = new Set();
    window.__ringTotal = new Set();
    const read = () => {
      const card = document.querySelector("[data-testid=run-card]");
      const ring = card?.querySelector("[data-testid=run-ring]");
      if (ring) {
        window.__ringDone.add(ring.getAttribute("data-done"));
        window.__ringTotal.add(ring.getAttribute("data-total"));
      }
      if (!card || card.getAttribute("data-sealed") === null) return;
      const lot = /Lote (\d+)/.exec(card.querySelector("b")?.textContent ?? "")?.[1];
      if (lot && card.querySelector("[data-testid=run-booklet]")) window.__sealedLots.add(lot);
    };
    new MutationObserver(read).observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
  });
const finish = async () => {
  await page.getByRole("button", { name: "Reanudar" }).click();
  await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
};

describe("escena de «uniendo»", { skip }, () => {
  it("el muro, la tarjeta del lote, las fases y la franja de lotes siguen el progreso real, sin scroll global", async () => {
    await viewport(1200, 780);
    await resetApp();
    await watchFlights("(^|\\s)run-fly(\\s|$)");
    await pausedMidRun();
    await stage().waitFor();
    assert.equal(await count("[data-testid=run-wall] [data-doc]"), TOTAL, "un recuadro por documento del plan");
    const done = await count("[data-testid=run-wall] [data-state=done]");
    assert.ok(done >= 1 && done < TOTAL, `la unión se detuvo a mitad (${done} de ${TOTAL} hechos)`);
    assert.equal(await count("[data-testid=run-rail] [data-lot]"), TOTAL, "una barra por lote en la franja");
    assert.ok((await count("[data-testid=run-rail] [data-status=sealed]")) >= 1, "hay lotes sellados en la franja");
    assert.equal(await page.locator("ol[aria-label='Fases de la unión'] [aria-current=step]").innerText(), "Unir");
    assert.ok((await page.evaluate(() => window.__flights)) >= 1, "al menos una hoja voló del muro al montón");
    assert.equal(await page.getByTestId("run-scene-art").getAttribute("aria-hidden"), "true", "el muro y la tarjeta son decorativos");
    // El montón nunca queda vacío: cada PDF del lote que aún no se unió aparece como hueco punteado, y en pausa no gira el arco de trabajo.
    assert.ok((await count("[data-testid=run-card] [data-testid=run-sheet-pending]")) + (await count("[data-testid=run-card] [data-testid=run-sheet]")) >= 1, "el montón de la tarjeta muestra los PDFs del lote");
    assert.equal(await count("[data-testid=run-ring-work]"), 0, "en pausa no hay arco de trabajo");
    assert.equal(await page.locator("#run-lot-line").getAttribute("role"), "status", "el avance se anuncia como estado");
    assert.match(await page.locator("#run-lot-line").innerText(), /Lote \d+ de 30/);
    const sc = await pageScroll();
    assert.ok(sc.sh <= sc.ch && sc.sw <= sc.cw, "la página no se desplaza");
    await shot("266-uniendo-escena-clara");
    await finish();
  });

  it("modo oscuro: la escena mantiene el contraste y se ve bien", async () => {
    await viewport(1200, 780);
    await page.emulateMedia({ colorScheme: "dark" });
    await resetApp();
    await pausedMidRun();
    await stage().waitFor();
    assert.deepEqual(await lowContrast(page), [], "texto con contraste AA en la escena, modo oscuro");
    await shot("267-uniendo-escena-oscura");
    await finish();
  });

  it("con «reducir movimiento»: escena estática, sin hojas voladoras ni animaciones infinitas", async () => {
    await viewport(1200, 780);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetApp();
    await watchFlights("run-(fly|trail|rip|shock)");
    await pausedMidRun();
    await stage().waitFor();
    assert.equal(await stage().getAttribute("data-reduced"), "true");
    assert.equal(await page.evaluate(() => window.__flights), 0, "no se crea ningún nodo de vuelo");
    const infinite = await page.evaluate(() =>
      [...document.querySelectorAll("[data-testid=run-stage] *, [data-testid=run-rail] *")].flatMap((e) => e.getAnimations()).filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity).length,
    );
    assert.equal(infinite, 0, "ninguna animación infinita en la escena");
    assert.ok((await count("[data-testid=run-wall] [data-state=done]")) >= 1, "el avance sigue visible (estático)");
    await shot("268-uniendo-escena-sin-movimiento");
    await finish();
  });
});

describe("lotes pequeños que se sellan al instante", { skip }, () => {
  it("el cuadernillo sellado y el anillo lleno llegan a verse en varios lotes aunque el siguiente arranque enseguida", async () => {
    await viewport(1200, 780);
    await resetApp();
    await loadMany(12);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 12 ·/).waitFor();
    await watchSealed();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const seen = await page.evaluate(() => ({ lots: [...window.__sealedLots], done: [...window.__ringDone], total: [...window.__ringTotal] }));
    assert.ok(seen.lots.length >= 6, `se vio sellarse al menos la mitad de los lotes (${seen.lots.join(",")})`);
    assert.deepEqual(seen.total, ["12"], "el anillo cuenta las páginas de toda la unión");
    assert.ok(seen.done.length >= 5, `el anillo avanza con los lotes y no se queda en 0 y 1 (${seen.done.join(",")})`);
  });
});

describe("lote fallido en vivo", { skip }, () => {
  it("un lote del medio falla (PDF roto sin cambiar de tamaño ni fecha) y la escena marca ESE lote; los demás se sellan", async () => {
    await viewport(1200, 780);
    await resetApp();
    const files = await loadMany(TOTAL);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(new RegExp(`Lote ${TOTAL} ·`)).waitFor();
    // Misma longitud y misma fecha: el análisis sigue creyendo que no cambió, pero qpdf ya no puede leerlo.
    const victim = files[1];
    const { atime, mtime } = fs.statSync(victim);
    const bytes = fs.readFileSync(victim);
    bytes.fill(0, bytes.length - 1024);
    fs.writeFileSync(victim, bytes);
    fs.utimesSync(victim, atime, mtime);
    await joinButton().click();
    // Entre el clic y el panel de unión el motor comprueba el espacio en disco (P7): se espera a que la unión haya empezado.
    await page.getByRole("button", { name: "Pausar" }).waitFor();
    // Se pausa y se reanuda a golpes hasta ver, con la unión detenida, el fallo del lote 2 y lotes posteriores sin tratar.
    let seen = null;
    for (let i = 0; i < 40 && !seen; i++) {
      const pause = page.getByRole("button", { name: "Pausar" });
      if (!(await pause.count())) break;
      await pause.click();
      await page.getByText(/En pausa/).waitFor();
      await sleep(900);
      const st = await page.evaluate(() => [...document.querySelectorAll("[data-testid=run-rail] [data-lot]")].map((e) => [Number(e.getAttribute("data-lot")), e.getAttribute("data-status")]));
      // Se espera a que el lote 3 ya esté sellado: pausar justo entre el 2 y el 3 es una carrera de la prueba, no del producto.
      if (st.some(([, s]) => s === "failed") && st.some(([, s]) => s === "pending") && st.find(([n]) => n === 3)?.[1] === "sealed") seen = st;
      else await page.getByRole("button", { name: "Reanudar" }).click();
      await sleep(120);
    }
    assert.ok(seen, "se vio el lote fallido con la unión detenida a mitad");
    const failed = seen.filter(([, s]) => s === "failed").map(([n]) => n);
    assert.deepEqual(failed, [2], "solo el lote 2 consta como fallido");
    assert.equal(seen.find(([n]) => n === 1)[1], "sealed", "el lote anterior sigue sellado");
    assert.equal(seen.find(([n]) => n === 3)[1], "sealed", "el lote posterior se selló pese al fallo");
    // La lista, el muro y la franja coinciden en cuál falló.
    assert.equal(await page.locator("ul[aria-label='Lotes de la unión'] li[data-status=failed]").count(), 1);
    assert.match(await page.locator("ul[aria-label='Lotes de la unión'] li[data-status=failed]").innerText(), /Lote 2\b/);
    assert.equal(await page.locator("[data-testid=run-wall] li[data-status=failed]").getAttribute("data-lot"), "2");
    assert.match(await page.locator("[data-testid=run-rail]").innerText(), /1 con fallo/);
    const sc = await pageScroll();
    assert.ok(sc.sh <= sc.ch && sc.sw <= sc.cw, "sin scroll global");
    await shot("273-uniendo-lote-fallido-en-vivo");
    await finish();
    await page.getByText(path.basename(victim)).first().waitFor();
  });
});

describe("fases reales de la unión", { skip }, () => {
  it("Analizar, Agrupar, Unir y Guardar se encienden con lo que anuncia el motor, en ese orden", async () => {
    await viewport(1200, 780);
    await resetApp();
    await loadMany(12);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(/Lote 12 ·/).waitFor();
    await page.evaluate(() => {
      window.__steps = [];
      const read = () => {
        const s = [...document.querySelectorAll("ol[aria-label='Fases de la unión'] li")].map((l) => l.getAttribute("data-state")[0]).join("");
        if (s && window.__steps.at(-1) !== s) window.__steps.push(s);
      };
      new MutationObserver(read).observe(document.body, { subtree: true, attributes: true, childList: true });
    });
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const steps = await page.evaluate(() => window.__steps);
    // «dddd» es el cierre de una unión completa (§11.2 punto 7): todas hechas, después de Guardar.
    const rank = (s) => (s === "dddd" ? 4 : [...s].reduce((a, c, k) => (c === "a" ? k : a), -1));
    assert.ok(steps.length >= 2, `se observaron varias fases (${steps.join(" ")})`);
    assert.equal(steps.at(-1), "dddd", `la unión completa termina con todas las fases hechas (${steps.join(" ")})`);
    const ranks = steps.map(rank);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `las fases nunca retroceden (${steps.join(" ")})`);
    assert.ok(steps.some((s) => s[2] === "a"), "Unir estuvo activa");
    assert.ok(steps.every((s) => s[0] !== "d" || s[1] !== "p"), "nunca Analizar hecha con Agrupar pendiente");
  });
});

describe("gráfica de distribución de lotes", { skip }, () => {
  it("la franja de resumen dibuja una barra por lote con la línea del límite, sin scroll global", async () => {
    await viewport(1200, 780);
    await resetApp();
    await loadMany(8);
    await page.getByLabel("Máx. páginas por lote").fill("2");
    const fig = page.getByRole("figure", { name: "Distribución de los lotes" });
    await fig.waitFor();
    await waitFor(async () => (await fig.locator("[data-state]").count()) === 4, "una barra por lote (8 facturas de 1 pág a 2 por lote = 4)");
    await fig.getByTestId("limit-line").waitFor();
    assert.equal(await fig.getByTestId("limit-line").getAttribute("aria-label"), "Límite: 2 páginas");
    const sc = await pageScroll();
    assert.ok(sc.sh <= sc.ch, "la página no se desplaza");
    await shot("269-grafica-distribucion");
  });
});

describe("texto largo en los Select", { skip }, () => {
  it("el valor se trunca con puntos suspensivos y su texto completo sale en un tooltip; la opción larga se ve entera en el desplegable", async () => {
    await viewport(1200, 780);
    await resetApp({ rulesOpen: ["order"] });
    await loadReal(2);
    const trigger = page.getByRole("combobox", { name: "Orden", exact: true });
    await trigger.evaluate((el) => (el.style.width = "150px"));
    const m = await trigger.locator("[data-slot=select-value]").evaluate((v) => {
      const cs = getComputedStyle(v);
      return { overflow: cs.overflow, textOverflow: cs.textOverflow, cut: v.scrollWidth > v.clientWidth, title: v.getAttribute("title") };
    });
    assert.deepEqual({ overflow: m.overflow, textOverflow: m.textOverflow, cut: m.cut }, { overflow: "hidden", textOverflow: "ellipsis", cut: true });
    assert.equal(m.title, null, "sin tooltip nativo (title)");
    await trigger.hover();
    await page.getByRole("tooltip").first().waitFor();
    assert.equal((await page.getByRole("tooltip").first().innerText()).trim(), "Natural (doc2 antes que doc10)", "el texto completo sale en el tooltip de shadcn");
    await page.mouse.move(0, 0);
    await trigger.click();
    const opt = page.getByRole("option", { name: "Natural (doc2 antes que doc10)", exact: true });
    await opt.waitFor();
    const o = await opt.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const t = el.querySelector("span:last-child") ?? el;
      return { full: t.scrollWidth <= t.clientWidth + 1, inside: r.left >= 0 && r.right <= innerWidth };
    });
    assert.deepEqual(o, { full: true, inside: true }, "la opción larga se ve completa y dentro de la ventana");
    await shot("270-select-texto-largo");
    await page.keyboard.press("Escape");
  });
});

describe("ventana pequeña", { skip }, () => {
  it("720×560: Reglas queda cerrada, la lista muestra al menos 5 filas y Reglas se abre como panel lateral", async () => {
    await viewport(720, 560);
    await resetApp({ rulesPanelOpen: true });
    await loadMany(12);
    assert.equal(await page.locator("aside[aria-label=Reglas]").count(), 0, "Reglas no ocupa espacio de la lista");
    const rows = await page.evaluate(() => {
      const vp = document.querySelector("[data-slot=scroll-area-viewport]").getBoundingClientRect();
      return [...document.querySelectorAll("li[data-row]")].filter((li) => {
        const r = li.getBoundingClientRect();
        return r.top >= vp.top - 1 && r.bottom <= vp.bottom + 1;
      }).length;
    });
    assert.ok(rows >= 5, `al menos 5 filas visibles en 720×560 (hay ${rows})`);
    const sc = await pageScroll();
    assert.ok(sc.sh <= sc.ch && sc.sw <= sc.cw, "sin scroll global");
    await shot("271-ventana-720x560-lista");
    await page.getByRole("button", { name: "Mostrar u ocultar las reglas" }).click();
    const dlg = page.getByRole("dialog", { name: "Reglas de unión" });
    await dlg.waitFor();
    await dlg.locator("aside[aria-label=Reglas]").waitFor();
    await shot("272-ventana-720x560-reglas-panel");
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });
  });
});
