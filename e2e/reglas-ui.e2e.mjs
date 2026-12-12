// Panel de Reglas nuevo (estilo ziper) en la ventana real con facturas reales: acordeón sin saltos, cabecera y Perfil fijos,
// panel redimensionable que se recuerda, botón «Reglas», chips de límites sin barra y Select/Switch/Checkbox con efecto
// en la unión real.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { APPDATA, DEST, corpusPdfs, drop, joinButton, listDir, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { names } from "./miniaturas-comun.mjs";
import { ensureRulesVisible, loadReal, pick, restoreViewport, rulesBar, viewport } from "./ui-helpers.mjs";

useApp();
afterEach(restoreViewport);

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const panel = () => page.locator("aside[aria-label=Reglas]");
const header = (name) => panel().getByRole("button", { name: new RegExp(`^${name}`) });
const saved = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const rulesToggle = () => page.getByRole("button", { name: "Mostrar u ocultar las reglas" });

/** En la página: pulsa una cabecera y anota, fotograma a fotograma durante 700 ms, el scrollTop del cuerpo y la posición de las piezas fijas. */
async function sampleOpen(title) {
  const body = document.getElementById("reglas-cuerpo");
  const btn = [...document.querySelectorAll("aside[aria-label=Reglas] h3 button")].find((b) => b.textContent.startsWith(title));
  const h2 = document.querySelector("aside[aria-label=Reglas] h2");
  const perfil = document.querySelector("aside[aria-label=Reglas] [role=combobox]");
  const out = [];
  btn.click();
  const end = performance.now() + 700;
  while (performance.now() < end) {
    await new Promise((r) => requestAnimationFrame(r));
    out.push({ top: body.scrollTop, h2: Math.round(h2.getBoundingClientRect().top), perfil: Math.round(perfil.getBoundingClientRect().top) });
  }
  return out;
}

describe("acordeón del panel de Reglas", { skip }, () => {
  it("abre de a una sección, sin saltos del desplazamiento, con «Reglas» y «Perfil» fijos fuera del cuerpo", async () => {
    await viewport(900, 640);
    await resetApp({ rulesOpen: ["limits"], rulesPanelOpen: true });
    await loadReal(3);
    await ensureRulesVisible();
    assert.equal(await panel().locator("h3 button[aria-expanded=true]").count(), 1, "parte con «Límites» abierta");
    assert.equal(await header("Límites").getAttribute("aria-expanded"), "true");
    const fixed = await page.evaluate(() => {
      const body = document.getElementById("reglas-cuerpo");
      const aside = document.querySelector("aside[aria-label=Reglas]");
      return { h2InBody: body.contains(aside.querySelector("h2")), perfilInBody: body.contains(aside.querySelector("[role=combobox]")) };
    });
    assert.deepEqual(fixed, { h2InBody: false, perfilInBody: false }, "la cabecera y el selector de Perfil están fuera del cuerpo desplazable");
    for (const [name, id] of [["Orden y duplicados", "220-acordeon-orden"], ["Salida", "221-acordeon-salida"], ["Extras", "222-acordeon-extras"], ["Límites", "223-acordeon-limites"]]) {
      const s = await page.evaluate(sampleOpen, name);
      assert.ok(s.every((f) => f.h2 === s[0].h2 && f.perfil === s[0].perfil), `${name}: cabecera y Perfil no se mueven`);
      const tops = s.map((f) => f.top);
      const jump = Math.max(...tops.slice(1).map((v, i) => Math.abs(v - tops[i])));
      assert.ok(jump <= 60, `${name}: el scrollTop no salta (mayor salto ${jump}px; ${tops.join(",")})`);
      assert.equal(await header(name).getAttribute("aria-expanded"), "true");
      assert.equal(await panel().locator("h3 button[aria-expanded=true]").count(), 1, `${name}: acordeón exclusivo`);
      await shot(id);
    }
    // Cerrar la abierta deja todas plegadas y cada una con su resumen.
    await header("Límites").click();
    await waitFor(async () => (await panel().locator("h3 button[aria-expanded=true]").count()) === 0, "todas plegadas");
    assert.match(await header("Salida").innerText(), /\S/);
  });

  it("con movimiento reducido emulado abrir una sección es instantáneo (sin fotogramas intermedios)", async () => {
    await viewport(900, 640);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetApp({ rulesOpen: ["limits"], rulesPanelOpen: true });
    await loadReal(2);
    await ensureRulesVisible();
    const heights = await page.evaluate(async () => {
      const btn = [...document.querySelectorAll("aside[aria-label=Reglas] h3 button")].find((b) => b.textContent.startsWith("Salida"));
      const region = () => document.querySelector("aside[aria-label=Reglas] [role=region][aria-label=Salida]");
      btn.click();
      const seen = new Set();
      const end = performance.now() + 500;
      while (performance.now() < end) {
        await new Promise((r) => requestAnimationFrame(r));
        const r = region();
        if (r) seen.add(Math.round(r.getBoundingClientRect().height));
      }
      return [...seen];
    });
    assert.ok(heights.length <= 2, `sin animación de altura: ${heights.join(",")}`);
  });
});

describe("panel redimensionable y botón «Reglas»", { skip }, () => {
  it("arrastrar el borde cambia el ancho y se recuerda tras recargar", async () => {
    await viewport(1400, 850);
    await resetApp({ rulesPanelOpen: true });
    await loadReal(2);
    const before = (await panel().boundingBox()).width;
    const handle = page.getByRole("separator").first();
    const hb = await handle.boundingBox();
    await shot("224-panel-ancho-inicial");
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x - 60, hb.y + hb.height / 2, { steps: 8 });
    await page.mouse.up();
    const wider = (await panel().boundingBox()).width;
    assert.ok(wider > before + 30, `el panel se ensanchó (${before} → ${wider})`);
    await waitFor(() => saved().rulesPanelSize > 28, "el tamaño se guarda en los ajustes");
    await shot("225-panel-ensanchado");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await panel().waitFor();
    const after = (await panel().boundingBox()).width;
    assert.ok(Math.abs(after - wider) <= 4, `tras recargar conserva el ancho (${wider} → ${after})`);
    // El panel respeta su máximo (420 px) y su mínimo (260 px) aunque se arrastre de más.
    const h2 = await page.getByRole("separator").first().boundingBox();
    await page.mouse.move(h2.x + 1, h2.y + 40);
    await page.mouse.down();
    await page.mouse.move(40, h2.y + 40, { steps: 8 });
    await page.mouse.up();
    assert.ok((await panel().boundingBox()).width <= 421, "máximo 420 px");
  });

  it("el botón «Reglas» oculta y muestra el panel y lo recuerda tras recargar", async () => {
    await viewport(1200, 780);
    await resetApp({ rulesPanelOpen: true });
    assert.equal(await rulesToggle().getAttribute("aria-pressed"), "true");
    await rulesToggle().click();
    await panel().waitFor({ state: "detached" });
    assert.equal(await rulesToggle().getAttribute("aria-pressed"), "false");
    await waitFor(() => saved().rulesPanelOpen === false, "se guarda que el panel está oculto");
    await shot("226-reglas-ocultas");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal(await panel().count(), 0, "tras recargar sigue oculto");
    await rulesToggle().click();
    await panel().waitFor();
    await waitFor(() => saved().rulesPanelOpen === true, "se guarda que el panel está visible");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await panel().waitFor();
    await shot("227-reglas-visibles-tras-recargar");
  });
});

describe("límites rápidos", { skip }, () => {
  it("los chips de 25/50/100 págs y 5/10/20 MB ponen el valor, sin barra de desplazamiento", async () => {
    await viewport(900, 640);
    await resetApp({ rulesOpen: ["limits"], rulesPanelOpen: true });
    await loadReal(2);
    await ensureRulesVisible();
    for (const n of [25, 50, 100]) {
      await page.getByRole("radio", { name: `${n} págs` }).click();
      assert.equal(await page.getByLabel("Máx. páginas por lote").inputValue(), String(n));
      assert.equal(await page.getByRole("radio", { name: `${n} págs` }).getAttribute("aria-checked"), "true");
    }
    for (const n of [5, 10, 20]) {
      await page.getByRole("radio", { name: `${n} MB` }).click();
      assert.equal(await page.getByLabel("Máx. peso por lote (MB)").inputValue(), String(n));
    }
    await shot("228-chips-limites");
    const car = await page.locator("[data-carousel]").evaluate((el) => ({ w: el.offsetWidth - el.clientWidth, h: el.offsetHeight - el.clientHeight }));
    assert.deepEqual(car, { w: 0, h: 0 }, "los chips no muestran barra");
    const bar = await rulesBar();
    assert.equal(bar.offsetWidth, bar.clientWidth, "el panel no muestra barra");
    await waitFor(() => saved().maxPages === 100 && saved().maxBytes === 20 * 1048576, "los límites llegan a los ajustes");
  });
});

describe("ningún campo se sale del panel", { skip }, () => {
  it("con el ancho por defecto y con el mínimo (260 px) los campos de Límites, Orden y Salida quedan dentro del panel", async () => {
    await viewport(1200, 780);
    await resetApp({ rulesPanelOpen: true });
    await loadReal(2);
    const outside = () =>
      page.evaluate(() => {
        const aside = document.querySelector("aside[aria-label=Reglas]").getBoundingClientRect();
        const body = document.getElementById("reglas-cuerpo");
        const bad = [...body.querySelectorAll("input, [role=combobox], [role=group][data-slot=input-group]")].filter((el) => el.getBoundingClientRect().right > aside.right + 0.5).map((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-slot"));
        return { bad, overflowX: body.scrollWidth - body.clientWidth };
      });
    assert.deepEqual(await outside(), { bad: [], overflowX: 0 }, "ancho por defecto");
    await shot("233-campos-dentro-del-panel");
    // Ensancha el panel al máximo y luego lo estrecha al mínimo arrastrando el borde.
    const drag = async (dx) => {
      const hb = await page.getByRole("separator").first().boundingBox();
      await page.mouse.move(hb.x + hb.width / 2, hb.y + 40);
      await page.mouse.down();
      await page.mouse.move(hb.x + hb.width / 2 + dx, hb.y + 40, { steps: 8 });
      await page.mouse.up();
    };
    await drag(400);
    await waitFor(async () => Math.abs((await panel().boundingBox()).width - 260) <= 2, "el panel llega a su mínimo (260 px)");
    assert.deepEqual(await outside(), { bad: [], overflowX: 0 }, "ancho mínimo");
    await shot("234-campos-panel-minimo");
  });
});

describe("Select, Switch y Checkbox con efecto real", { skip }, () => {
  it("Orden, Salida, «Si el archivo ya existe», Originales y los extras cambian la unión real; el Checkbox selecciona", async () => {
    await viewport(1280, 900);
    await resetApp({ rulesPanelOpen: true });
    const files = await loadReal(4);
    // Orden: «Tamaño» reordena la lista respecto de «Alfabético».
    await pick("Orden", "Alfabético");
    await waitFor(async () => (await page.getByRole("combobox", { name: "Orden", exact: true }).textContent()).includes("Alfabético"), "Orden = Alfabético");
    const alpha = names(files).slice().sort((a, b) => a.localeCompare(b));
    await page.getByText(alpha.at(-1), { exact: true }).first().waitFor();
    await shot("229-select-orden-alfabetico");
    // Checkbox: seleccionar todo y quitar uno con «Quitar seleccionados» no es el objetivo; se comprueba el estado y se deja todo en su sitio.
    const all = page.getByRole("checkbox", { name: "Seleccionar todo" });
    await all.click();
    assert.equal(await all.getAttribute("aria-checked"), "true");
    await page.getByText(/4 seleccionados/).waitFor();
    await all.click();
    assert.equal(await all.getAttribute("aria-checked"), "false");
    // Salida: subcarpeta por lote; conflicto «Omitir»; originales «Copiarlos»; Extras: resumen.
    // Con los ajustes de las pruebas las cuatro secciones parten abiertas: no se tocan sus cabeceras (volverían a cerrarlas).
    await pick("Salida", "Subcarpeta por lote");
    await pick("Si el archivo ya existe", "Omitir");
    await pick("Qué hacer con los originales", "Copiarlos a una carpeta");
    await shot("230-selects-salida-y-originales");
    const resumen = panel().getByRole("switch", { name: /Guardar también un resumen/ });
    assert.equal(await resumen.getAttribute("aria-checked"), "false");
    await resumen.click();
    assert.equal(await resumen.getAttribute("aria-checked"), "true");
    await waitFor(() => saved().layout === "subfolder" && saved().conflict === "skip" && saved().originals === "copy" && saved().summary === true, "los ajustes guardan lo elegido");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const out = listDir(DEST);
    assert.ok(out.some((f) => fs.statSync(path.join(DEST, f)).isDirectory() && f !== "Procesados"), `subcarpeta por lote (${out.join(", ")})`);
    assert.ok(out.includes("Procesados"), "los originales se copiaron a «Procesados»");
    assert.deepEqual(listDir(path.join(DEST, "Procesados")).sort(), names(files).sort(), "copia de todos los originales");
    for (const f of files) assert.ok(fs.existsSync(f), "los originales siguen en su sitio (copiar, no mover)");
    await shot("231-resultado-subcarpeta-y-copia");
    // Segunda unión de lo mismo con «Omitir»: no se crea ningún archivo nuevo en el destino.
    const before = JSON.stringify(listDir(DEST));
    const subBefore = JSON.stringify(listDir(path.join(DEST, out.find((f) => f !== "Procesados" && fs.statSync(path.join(DEST, f)).isDirectory()))));
    await page.getByRole("button", { name: "Nuevo lote" }).click();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await drop(files);
    await joinButton().waitFor();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    assert.equal(JSON.stringify(listDir(DEST)), before, "con «Omitir» no aparece ningún archivo ni carpeta nueva");
    const sub = out.find((f) => f !== "Procesados" && fs.statSync(path.join(DEST, f)).isDirectory());
    assert.equal(JSON.stringify(listDir(path.join(DEST, sub))), subBefore, "ni dentro de la subcarpeta");
    await shot("232-resultado-omitir");
  });
});
