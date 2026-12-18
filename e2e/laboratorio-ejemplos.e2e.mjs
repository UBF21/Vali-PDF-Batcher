// Laboratorio de ejemplos de la Ayuda (spec laboratorio-de-ejemplos §10), parte 1: abrir, reproducir cada pestaña y editar. Capturas 312-316.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { page, shot, useApp } from "./harness.mjs";
import { lab, stage, tab, queueCards, queueCard, status, play, pause, segments, openLab, resultLots, fileCount, speed2, playToEnd, toEnd, stepLabel, near, statCard, statNumbers, capGroup, lotsIn, scrollLab, cleanUp } from "./laboratorio-comun.mjs";
import { DEFAULTS, helpui, TOPIC, randomVals, reference, t, TABS } from "./laboratorio-referencia.mjs";

useApp();
afterEach(cleanUp);

describe("laboratorio de ejemplos: abrir y reproducir cada pestaña (es, claro)", () => {
  it("se abre desde el índice de la Ayuda con las 5 pestañas y la invitación en la región de estado", async () => {
    await openLab();
    assert.equal(await lab().getByRole("tab").count(), 5);
    assert.equal(await lab().getByRole("status").count(), 1, "una sola región viva");
    assert.match(await status().innerText(), /Pulsa Reproducir/);
    assert.equal(await queueCards().count(), 6);
    await scrollLab("start");
    await shot("312-laboratorio-ejemplos-claro-inicio");
  });

  it("se encuentra por la búsqueda de la Ayuda", async () => {
    await openLab({ search: true });
    await tab("paginas").waitFor();
    assert.equal(await page.getByRole("textbox", { name: helpui("search") }).inputValue(), TOPIC().split(" ")[0], "el tema se abrió desde el resultado de la búsqueda");
  });

  for (const id of TABS) {
    it(`«${id}»: reproducir 2× hasta el final da los lotes esperados`, async () => {
      await openLab();
      await tab(id).click();
      const d = DEFAULTS[id];
      near(reference(d.vals, d.cap, d.opts), d.expected, "referencia del propio test");
      const events = await segments().count();
      assert.ok(events >= d.expected.length * 2 - 1, "al menos un evento por colocar y por sellar");
      await playToEnd();
      near(await resultLots(), d.expected, `lotes de «${id}»`);
      assert.equal(await fileCount(), d.expected.length);
      assert.equal(await lotsIn().count(), d.expected.length, "un lote dibujado por archivo");
      assert.match(await stepLabel(), new RegExp(String(events)));
      if (id === "paginas") await shot("313-laboratorio-ejemplos-paginas-final");
      if (id === "grande") await shot("314-laboratorio-ejemplos-grande-final");
    });
  }
});

describe("laboratorio de ejemplos: editar y comparar", () => {
  it("el tope (atajo y botones) y un documento cambian el resultado y detienen la reproducción", async () => {
    await openLab();
    await speed2();
    await play().click();
    await pause().waitFor();
    // Cambiar el tope detiene la reproducción y vuelve al paso 0.
    await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 50 }) }).click();
    await play().waitFor();
    assert.match(await stepLabel(), /0/);
    await toEnd();
    near(await resultLots(), reference([10, 8, 9, 3, 20, 5], 50), "tope 50");
    // «Subir el tope» (+5) y «Bajar el tope» (−5).
    await capGroup("pages").getByRole("button", { name: t("cap.more") }).click();
    await toEnd();
    near(await resultLots(), reference([10, 8, 9, 3, 20, 5], 55), "tope 55");
    await capGroup("pages").getByRole("button", { name: t("cap.less") }).click();
    await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 15 }) }).click();
    await toEnd();
    near(await resultLots(), reference([10, 8, 9, 3, 20, 5], 15), "tope 15");
    // Editar un documento: A (10) +3 con el tope por defecto.
    await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 25 }) }).click();
    await queueCard("A").click();
    for (let i = 0; i < 3; i++) await lab().getByRole("button", { name: t("doc.more", { name: "A" }) }).click();
    await toEnd();
    near(await resultLots(), reference([13, 8, 9, 3, 20, 5], 25), "A = 13");
    // Restablecer vuelve a los datos de partida.
    await lab().getByRole("button", { name: t("reset") }).click();
    await toEnd();
    near(await resultLots(), DEFAULTS.paginas.expected, "restablecido");
  });

  it("«Por peso»: editar tope y documento (coma decimal) con holgura del 5 %", async () => {
    await openLab();
    await tab("peso").click();
    await capGroup("mb").getByRole("button", { name: t("preset.mb", { count: 24 }) }).click();
    await toEnd();
    near(await resultLots(), reference(DEFAULTS.peso.vals, 24, { slack: 0.05 }), "peso tope 24");
    assert.match(await lab().locator("ul > li").first().innerText(), /\d,\d/, "coma decimal en español");
    await capGroup("mb").getByRole("button", { name: t("preset.mb", { count: 12 }) }).click();
    await queueCard("B").click();
    await lab().getByRole("button", { name: t("doc.more", { name: "B" }) }).click(); // 4,1 → 4,6
    await toEnd();
    near(await resultLots(), reference([6.2, 4.6, 5.5, 1.8, 9.4, 2.7], 12, { slack: 0.05 }), "B = 4,6 MB");
  });

  it("«Adelantar» sube el relleno y apagarlo lo baja; la sugerencia lo apaga", async () => {
    await openLab();
    await tab("adelantar").click();
    await toEnd();
    near(await resultLots(), [48, 42, 40], "adelantar encendido");
    assert.deepEqual(await statNumbers(t("stats.fill")), ["87"], "relleno con adelantar");
    assert.deepEqual(await statNumbers(t("stats.gain")), ["65", "87"], "mejora: de 65 % a 87 %");
    assert.ok((await lab().getByText(t("card.advanced")).count()) > 0, "las tarjetas adelantadas llevan su chip");
    await lab().getByRole("switch", { name: t("look.aria") }).click();
    await toEnd();
    near(await resultLots(), [30, 40, 45, 15], "adelantar apagado");
    assert.deepEqual(await statNumbers(t("stats.fill")), ["65"], "relleno sin adelantar");
    assert.match(await statCard(t("stats.gain")), new RegExp(t("stats.gainOff")));
    // La sugerencia «Apaga Adelantar» lo apaga también: encender y sugerir.
    await lab().getByRole("switch", { name: t("look.aria") }).click();
    await lab().getByRole("button", { name: new RegExp(t("suggest.adelantar")) }).click();
    assert.equal(await lab().getByRole("switch", { name: t("look.aria") }).getAttribute("aria-checked"), "false");
    await shot("315-laboratorio-ejemplos-adelantar-apagado");
  });

  it("«Documento grande» parte B en piezas iguales y la sugerencia lo lleva a 90 páginas", async () => {
    await openLab();
    await tab("grande").click();
    for (const n of ["A", "B_parte1", "B_parte2", "B_parte3", "C"]) assert.equal(await queueCard(n).count(), 1, `pieza ${n}`);
    assert.equal(await queueCards().count(), 5);
    await lab().getByRole("button", { name: new RegExp(t("suggest.grande")) }).click(); // B = 90
    await toEnd();
    near(await resultLots(), reference([12, 90, 8], 25, { split: true }), "B = 90 en 4 piezas");
    assert.equal((await resultLots()).length, 6);
  });

  it("«Último lote»: sugerencia a tope 20 da [16, 14, 13]", async () => {
    await openLab();
    await tab("ultimo").click();
    await lab().getByRole("button", { name: new RegExp(t("suggest.ultimo")) }).click();
    await toEnd();
    near(await resultLots(), [16, 14, 13], "último con tope 20");
    assert.deepEqual(await statNumbers(t("stats.last")), ["13"]);
  });

  it("selección, añadir/quitar con límites 1–8 y aleatorio determinista por semilla", async () => {
    await openLab();
    // Selección: anillo (aria-pressed), editor y pista.
    assert.match(await lab().getByText(t("doc.hint")).innerText(), /Toca un documento/);
    await queueCard("C").click();
    assert.equal(await queueCard("C").getAttribute("aria-pressed"), "true");
    await lab().getByRole("group", { name: t("doc.group", { name: "C" }) }).waitFor();
    await queueCard("C").click();
    assert.equal(await queueCard("C").getAttribute("aria-pressed"), "false");
    await lab().getByText(t("doc.hint")).waitFor();
    // Añadir hasta 8 (+ ≈ 30 % del tope = 8 pág.).
    const add = lab().getByRole("button", { name: t("add") });
    for (let i = 0; i < 2; i++) await add.click();
    assert.equal(await queueCards().count(), 8);
    assert.ok(await add.isDisabled(), "con 8 documentos «Añadir» se deshabilita");
    await toEnd();
    near(await resultLots(), reference([10, 8, 9, 3, 20, 5, 8, 8], 25), "con 8 documentos (los añadidos de 8 pág.)");
    // Quitar hasta 1 (vuelta al paso 0: las tarjetas de un lote no son interactivas).
    await lab().getByRole("button", { name: t("restart") }).click();
    for (let n = 8; n > 1; n--) {
      await queueCard("A").click();
      await lab().getByRole("button", { name: t("doc.remove", { name: "A" }) }).click();
    }
    assert.equal(await queueCards().count(), 1);
    await queueCard("A").click();
    assert.ok(await lab().getByRole("button", { name: t("doc.remove", { name: "A" }) }).isDisabled(), "con 1 documento no se puede quitar");
    // Aleatorio: la semilla visible sube de 1 en 1 y los valores salen del generador con esa semilla.
    const rnd = lab().getByRole("button", { name: new RegExp(`^${t("random")}`) });
    const seedOf = async () => Number((await rnd.innerText()).match(/\d+/)[0]);
    for (let i = 0; i < 2; i++) {
      const seed = await seedOf();
      await rnd.click();
      assert.equal(await seedOf(), seed + 1);
      assert.equal(await queueCards().count(), 6);
      const sizes = await queueCards().evaluateAll((els) => els.map((e) => Number(e.getAttribute("aria-label").match(/(\d+)\s*(?:página|page)/)[1])));
      assert.deepEqual(sizes, randomVals(25, seed, "pages"), `valores con la semilla ${seed}`);
    }
  });

  it("cambiar de pestaña conserva lo editado y vuelve al paso 0; «Restablecer» solo toca la activa", async () => {
    await openLab();
    await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 50 }) }).click();
    await queueCard("A").click();
    await lab().getByRole("button", { name: t("doc.more", { name: "A" }) }).click();
    await tab("ultimo").click();
    await capGroup("pages").getByRole("button", { name: t("cap.more") }).click(); // 30
    await toEnd();
    await tab("paginas").click();
    assert.equal(await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 50 }) }).getAttribute("aria-pressed"), "true");
    assert.match(await queueCard("A").getAttribute("aria-label"), /11/);
    assert.equal(await queueCard("A").getAttribute("aria-pressed"), "false", "cambiar de pestaña limpia la selección");
    assert.match(await stepLabel(), /0/);
    await lab().getByRole("button", { name: t("reset") }).click();
    await tab("ultimo").click();
    assert.equal(await capGroup("pages").getByRole("button", { name: t("preset.pages", { count: 25 }) }).getAttribute("aria-pressed"), "false", "«Último lote» sigue con tope 30");
  });
});

