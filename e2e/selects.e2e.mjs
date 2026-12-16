// Los selects de toda la app son el mismo componente: mismo alto de control, lista desplegable pegada debajo con el ancho del control
// y los ítems resaltan por fondo, sin contorno de foco (ni en ratón ni con teclado).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { page, resetApp, shot, useApp } from "./harness.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();

/** Sin contorno visible: ninguno, de ancho 0 o transparente (`outline-hidden` de Tailwind). */
const noOutline = (o) => o.style === "none" || parseFloat(o.width) === 0 || /^rgba\(0, 0, 0, 0\)$|transparent/.test(o.color ?? "");
const trigger = (name) => page.getByRole("combobox", { name, exact: true });
const box = (loc) => loc.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return { h: Math.round(r.height), w: Math.round(r.width), radius: cs.borderTopLeftRadius, border: cs.borderTopWidth };
});

/** Abre el desplegable, baja con el teclado hasta la 2.ª opción y devuelve cómo se ve ese ítem enfocado y la lista. */
async function focusedOption(combo) {
  await combo.click();
  const list = page.getByRole("listbox");
  await list.waitFor();
  // La lista se abre con un zoom de entrada: se mide con la animación terminada, no a medio camino (el ancho cambia durante ella).
  await page.evaluate(() => Promise.all((document.querySelector("[data-slot=select-content]")?.getAnimations({ subtree: true }) ?? []).map((a) => a.finished.catch(() => {}))));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const info = await page.evaluate(() => {
    const o = document.activeElement;
    const content = o?.closest("[data-slot=select-content]");
    const cs = o ? getComputedStyle(o) : null;
    const tr = document.querySelector("[data-slot=select-trigger][aria-expanded=true]")?.getBoundingClientRect();
    return {
      role: o?.getAttribute("role"),
      outlineStyle: cs?.outlineStyle,
      outlineWidth: cs?.outlineWidth,
      outlineColor: cs?.outlineColor,
      background: cs?.backgroundColor,
      popper: content?.getAttribute("data-align-trigger"),
      contentWidth: content ? Math.round(content.getBoundingClientRect().width) : 0,
      triggerWidth: tr ? Math.round(tr.width) : 0,
      contentTop: content ? Math.round(content.getBoundingClientRect().top) : 0,
      triggerBottom: tr ? Math.round(tr.bottom) : 0,
    };
  });
  return info;
}

describe("select genérico", () => {
  it("Perfil y Orden (Reglas) tienen el mismo alto y forma, y el ítem enfocado resalta sin contorno", async () => {
    await viewport(1200, 780);
    await resetApp({ rulesPanelOpen: true, rulesOpen: ["order"] });
    const perfil = trigger("Perfil");
    const orden = trigger("Orden");
    await perfil.waitFor();
    await orden.waitFor();
    const a = await box(perfil);
    const b = await box(orden);
    assert.deepEqual({ h: a.h, radius: a.radius, border: a.border }, { h: b.h, radius: b.radius, border: b.border }, "Perfil y Orden se ven iguales");
    assert.ok(a.h >= 40, `el control mide al menos 40 px (${a.h})`);

    const info = await focusedOption(orden);
    assert.equal(info.role, "option", "el foco está en un ítem de la lista");
    assert.ok(noOutline({ style: info.outlineStyle, width: info.outlineWidth, color: info.outlineColor }), `el ítem enfocado no lleva contorno (${info.outlineStyle} ${info.outlineWidth} ${info.outlineColor})`);
    assert.notEqual(info.background, "rgba(0, 0, 0, 0)", "el ítem enfocado se resalta con fondo");
    assert.equal(info.popper, "false", "la lista no se alinea sobre el control");
    assert.ok(Math.abs(info.contentWidth - info.triggerWidth) <= 2, `la lista tiene el ancho del control (${info.contentWidth} vs ${info.triggerWidth})`);
    assert.ok(info.contentTop >= info.triggerBottom - 1, "la lista se abre pegada debajo del control");
    await shot("274-select-item-enfocado");
    await page.keyboard.press("Escape");
  });

  it("el select de idioma (Ajustes) y el del historial usan el mismo estilo que los de Reglas", async () => {
    await viewport(1200, 780);
    await resetApp({ rulesPanelOpen: true });
    const ref = await box(trigger("Perfil"));

    await page.keyboard.press("Control+5");
    const idioma = trigger("Idioma de la aplicación");
    await idioma.waitFor();
    const i = await box(idioma);
    assert.deepEqual({ h: i.h, radius: i.radius, border: i.border }, { h: ref.h, radius: ref.radius, border: ref.border }, "Ajustes: mismo alto y forma");
    const info = await focusedOption(idioma);
    assert.ok(noOutline({ style: info.outlineStyle, width: info.outlineWidth, color: info.outlineColor }), "Ajustes: el ítem enfocado no lleva contorno");
    assert.equal(info.popper, "false", "Ajustes: lista desplegada debajo, no alineada sobre el control");
    await page.keyboard.press("Escape");

    const limite = page.locator("#historial-limite");
    await limite.waitFor();
    const r = await box(limite);
    assert.equal(r.h, ref.h, "Ajustes · historial: mismo alto");
    assert.equal(r.radius, ref.radius, "Ajustes · historial: misma forma");
    const hinfo = await focusedOption(limite);
    assert.ok(noOutline({ style: hinfo.outlineStyle, width: hinfo.outlineWidth, color: hinfo.outlineColor }), "Ajustes · historial: el ítem enfocado no lleva contorno");
    await page.keyboard.press("Escape");
  });

  it("los ítems de los menús contextuales y desplegables tampoco llevan contorno de foco", async () => {
    await viewport(1200, 780);
    await resetApp();
    await page.getByRole("button", { name: "Apariencia" }).click();
    const item = page.getByRole("menuitemradio").first();
    await item.waitFor();
    await page.keyboard.press("ArrowDown");
    const out = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return { role: el?.getAttribute("role"), style: cs?.outlineStyle, width: cs?.outlineWidth, color: cs?.outlineColor };
    });
    assert.match(out.role ?? "", /^menuitem/, "el foco está en un ítem del menú");
    assert.ok(noOutline(out), `el ítem del menú no lleva contorno (${out.style} ${out.width} ${out.color})`);
    await page.keyboard.press("Escape");
    await restoreViewport();
  });
});
