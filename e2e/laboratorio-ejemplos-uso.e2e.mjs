// Laboratorio de ejemplos de la Ayuda (spec laboratorio-de-ejemplos §10), parte 2: teclado, narración, movimiento, escala y consola. Capturas 316-325.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { page, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { lab, stage, tab, queueCards, queueCard, status, play, pause, segments, openLab, resultLots, fileCount, speed2, playToEnd, toEnd, stepLabel, near, statCard, capGroup, lotsIn, scrollLab, errors, cleanUp } from "./laboratorio-comun.mjs";
import { DEFAULTS, helpui, randomVals, reference, t, TABS } from "./laboratorio-referencia.mjs";

useApp();
afterEach(cleanUp);

describe("laboratorio de ejemplos: teclado, narración y movimiento", () => {
  it("Espacio, ←, →, Inicio y Fin gobiernan el reproductor y no disparan atajos globales", async () => {
    await openLab();
    await page.evaluate(() => {
      window.__leaked = [];
      window.addEventListener("keydown", (e) => ["ArrowLeft", "ArrowRight", "Home", "End", " "].includes(e.key) && window.__leaked.push(e.key));
    });
    const total = await segments().count();
    await lab().focus();
    await page.keyboard.press("ArrowRight");
    assert.match(await stepLabel(), new RegExp(t("stepOf", { n: 1, total }), "i"));
    assert.match(await status().innerText(), /A \(10 pág\.\) entra al lote 1: lleva 10 de 25/);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    assert.match(await stepLabel(), new RegExp(t("stepOf", { n: 1, total }), "i"));
    await page.keyboard.press("End");
    assert.match(await stepLabel(), new RegExp(t("stepOf", { n: total, total }), "i"));
    await lab().locator("ul > li").first().waitFor();
    assert.match(await status().innerText(), /Último lote 3/);
    await page.keyboard.press("Home");
    assert.match(await stepLabel(), new RegExp(t("stepOf", { n: 0, total }), "i"));
    await page.keyboard.press(" ");
    await pause().waitFor();
    await page.keyboard.press(" ");
    await play().waitFor();
    assert.deepEqual(await page.evaluate(() => window.__leaked), [], "ninguna tecla del laboratorio llegó a los atajos globales");
    await page.getByRole("heading", { level: 1, name: helpui("title") }).waitFor();
  });

  it("la narración está en role=status y dice cada tipo de evento", async () => {
    await openLab();
    await lab().focus();
    const seen = new Set();
    const total = await segments().count();
    for (let i = 0; i < total; i++) {
      await page.keyboard.press("ArrowRight");
      const s = await status().innerText();
      for (const [k, re] of [["nofit", /no cabe: 18 \+ 9 > 25/], ["place", /entra al lote/], ["last", /Último lote 3/]]) if (re.test(s)) seen.add(k);
    }
    assert.deepEqual([...seen].sort(), ["last", "nofit", "place"]);
    assert.equal(await lab().locator("[aria-live]").count(), 1, "única región viva");
  });

  it("en inglés la narración y el resultado salen en inglés", async () => {
    await openLab({ language: "en" });
    await tab("paginas").click();
    await lab().focus();
    await page.keyboard.press("ArrowRight");
    assert.match(await status().innerText(), /A \(10 pages?\) goes into batch 1: it holds 10 of 25/);
    await toEnd();
    near(await resultLots(), [18, 12, 25], "lotes en inglés");
    assert.match(await lab().getByText(/Result: 3 files/).innerText(), /Result: 3 files/);
    await shot("316-laboratorio-ejemplos-ingles-final");
  });

  it("con «reducir movimiento» no hay partículas ni cinta y el resultado es el mismo", async () => {
    const run = async (reduced) => {
      await openLab({ reduced });
      await tab("adelantar").click();
      await speed2();
      await play().click();
      await sleep(900);
      const belt = await stage().locator(".lab-belt").evaluate((el) => ({ run: el.classList.contains("lab-belt-run"), display: getComputedStyle(el).display, anim: getComputedStyle(el).animationName }));
      await pause().click();
      await toEnd();
      await lab().locator("ul > li").first().waitFor();
      const sparks = await stage().locator(".lab-spark").evaluateAll((els) => ({ n: els.length, shown: els.filter((e) => getComputedStyle(e).display !== "none").length }));
      return { belt, sparks, lots: await resultLots() };
    };
    const normal = await run("no-preference");
    assert.ok(normal.sparks.shown > 0, "control: con movimiento hay partículas");
    assert.equal(normal.belt.run, true, "control: la cinta corre mientras se reproduce");
    const reduced = await run("reduce");
    assert.equal(reduced.sparks.shown, 0, "sin partículas visibles");
    assert.equal(reduced.belt.display, "none", "sin cinta");
    const longAnimations = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && Number(a.effect?.getComputedTiming().duration) > 1).map((a) => a.animationName ?? a.transitionProperty ?? "?"));
    assert.deepEqual(longAnimations, [], "ninguna animación de más de 1 ms");
    near(reduced.lots, normal.lots, "mismo resultado");
    near(reduced.lots, [48, 42, 40], "el resultado esperado");
  });

  it("más de 5 lotes: el escenario hace scroll horizontal y el último lote queda visible", async () => {
    await openLab({ reduced: "reduce" });
    for (let i = 0; i < 2; i++) await lab().getByRole("button", { name: t("add") }).click();
    for (let i = 0; i < 3; i++) await capGroup("pages").getByRole("button", { name: t("cap.less") }).click(); // tope 10
    await toEnd();
    const expected = reference([10, 8, 9, 3, 20, 5, 8, 8], 10);
    assert.ok(expected.length > 5, `hay más de 5 lotes (${expected.length})`);
    near(await resultLots(), expected, "lotes con tope 10");
    assert.equal(await lotsIn().count(), expected.length, "ningún lote se trunca");
    const n = expected.length;
    const info = () =>
      stage().evaluate((root, n) => {
        const vp = root.querySelector("[data-slot=scroll-area-viewport]");
        const r = root.getBoundingClientRect();
        const l = root.querySelector(`[data-lot="${n}"]`).getBoundingClientRect();
        return { scrolls: vp.scrollWidth > vp.clientWidth + 1, scrollLeft: vp.scrollLeft, visible: l.left >= r.left - 1 && l.right <= r.right + 1 };
      }, n);
    await waitFor(async () => (await info()).visible, "el último lote visible");
    const got = await info();
    assert.ok(got.scrolls && got.scrollLeft > 0, `scroll horizontal (${JSON.stringify(got)})`);
    assert.equal(await stage().locator("[data-status=excess]").count(), 1, "el documento de 20 pág. va solo y «Excede»");
    await shot("317-laboratorio-ejemplos-muchos-lotes");
  });
});

describe("laboratorio de ejemplos: oscuro y ventana angosta", () => {
  for (const [w, h] of [[1200, 780], [720, 560]]) {
    for (const [theme, label] of [["light", "claro"], ["dark", "oscuro"]]) {
      it(`${w}×${h} ${label}: reproduce, sin desbordar y con capturas`, async () => {
        await openLab({ theme, w, h, language: w === 720 ? "en" : "es" });
        await tab("adelantar").click();
        await toEnd();
        near(await resultLots(), [48, 42, 40], "adelantar");
        const overflow = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - document.documentElement.clientWidth, dark: document.documentElement.classList.contains("dark") }));
        assert.ok(overflow.x <= 1, `sin scroll horizontal de la página (${overflow.x})`);
        assert.equal(overflow.dark, theme === "dark");
        const n = w === 1200 ? (theme === "light" ? 318 : 319) : theme === "light" ? 320 : 321;
        await scrollLab("start");
        await shot(`${n}-laboratorio-ejemplos-adelantar-${w}x${h}-${label}`);
        if (w === 1200) {
          await scrollLab("end");
          await shot(`${n + 4}-laboratorio-ejemplos-resultado-${w}x${h}-${label}`);
        }
      });
    }
  }
});

describe("laboratorio de ejemplos: consola limpia", () => {
  it("no hubo errores de consola ni excepciones de la página", () => {
    assert.deepEqual(errors, []);
  });
});

