// Panel de reglas en secciones plegables (Collapsible, Select, Switch, Tooltip y ToggleGroup de shadcn) sobre la ventana real
// y con facturas reales (copias): cabe sin desplazamiento con «Límites» abierta a 900×640, cada sección se abre sin saltos y
// cada regla cambiada llega al plan o a la unión real. El ancho de la pantalla no cambia entre fases.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { choose, copyReal, corpusPdfs, drop, joinButton, listDir, DEST, page, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { names } from "./miniaturas-comun.mjs";
import { closeRulesSheet, ensureRulesVisible } from "./ui-helpers.mjs";

useApp();

const skip = corpusPdfs().length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const ONLY_LIMITS = { rulesOpen: ["limits"], rulesPanelOpen: true };

let sizing = null;
async function resize(width, height) {
  sizing ??= await page.context().newCDPSession(page);
  await sizing.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
}
afterEach(async () => {
  await page.emulateMedia({ reducedMotion: null });
  if (!sizing) return;
  await sizing.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  await sizing.detach().catch(() => {});
  sizing = null;
});

async function load(settings, n = 3) {
  await resetApp(settings);
  const files = copyReal(n);
  await drop(files);
  for (const f of names(files)) await page.getByText(f, { exact: true }).first().waitFor();
  await joinButton().waitFor();
  // En ventana compacta (<1024 px o <700 px de alto) Reglas es un panel lateral que parte cerrado.
  if (settings.rulesPanelOpen !== false) await ensureRulesVisible();
  return files;
}

const panel = () => page.locator("aside[aria-label=Reglas]");
const header = (name) => panel().getByRole("button", { name: new RegExp(`^${name}`) });
/** Cuerpo con desplazamiento del panel (el contenedor de las secciones) y si necesita desplazarse. */
const scrollInfo = () =>
  page.evaluate(() => {
    const body = document.getElementById("reglas-cuerpo");
    const aside = document.querySelector("aside[aria-label=Reglas]");
    return { scrollable: body.scrollHeight > body.clientHeight + 1, body: [body.scrollHeight, body.clientHeight], aside: Math.round(aside.getBoundingClientRect().height), vh: window.innerHeight };
  });

/** Los chips de límites rápidos están completos dentro del cuerpo con desplazamiento del panel. */
const chipsInView = () =>
  page.evaluate(() => {
    const body = document.getElementById("reglas-cuerpo").getBoundingClientRect();
    const chips = document.querySelector("[data-carousel]").getBoundingClientRect();
    return chips.top >= body.top - 1 && chips.bottom <= body.bottom + 1;
  });
const rulesBarWidths = () => page.evaluate(() => { const b = document.getElementById("reglas-cuerpo"); return { offsetWidth: b.offsetWidth, clientWidth: b.clientWidth }; });

/** En la página: pulsa la cabecera y anota su posición vertical en cada fotograma durante 700 ms. */
async function sampleHeaderTop(title) {
  const btn = [...document.querySelectorAll("aside[aria-label=Reglas] h3 button")].find((b) => b.textContent.startsWith(title));
  const out = [];
  btn.click();
  const end = performance.now() + 700;
  while (performance.now() < end) {
    await new Promise((r) => requestAnimationFrame(r));
    out.push(Math.round(btn.getBoundingClientRect().top));
  }
  return out;
}

describe("panel de reglas: tamaño", { skip }, () => {
  it("900×640 con «Límites» abierta: el panel cabe en la ventana, sin barra, y los chips de límites quedan a la vista", async () => {
    await resize(900, 640);
    await load(ONLY_LIMITS);
    await shot("200-reglas-limites-900x640");
    const info = await scrollInfo();
    assert.ok(await chipsInView(), `los chips de límites se ven dentro del cuerpo del panel (${info.body})`);
    assert.equal((await rulesBarWidths()).offsetWidth, (await rulesBarWidths()).clientWidth, "sin barra de desplazamiento visible");
    assert.ok(info.aside <= info.vh, `el panel (${info.aside}px) cabe en la ventana (${info.vh}px)`);
    assert.equal(await header("Salida").getAttribute("aria-expanded"), "false");
    assert.ok(await page.getByLabel("Máx. páginas por lote").isVisible());
    assert.equal(await page.getByLabel("Nombre del lote").count(), 0, "lo plegado no está en pantalla");
  });

  it("500×900: el panel parte oculto, «Reglas» lo muestra debajo de la lista y los chips no muestran barra", async () => {
    await resize(500, 900);
    await load({ rulesOpen: ["limits"], rulesPanelOpen: false });
    await shot("201-reglas-angosto-oculto-500x900");
    assert.equal(await panel().count(), 0, "oculto: no hay panel");
    const toggle = page.getByRole("button", { name: "Mostrar u ocultar las reglas" });
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    await toggle.click();
    await page.getByLabel("Máx. páginas por lote").waitFor();
    await sleep(300);
    await shot("202-reglas-angosto-desplegado-500x900");
    const dlg = page.getByRole("dialog", { name: "Reglas de unión" });
    assert.equal(await dlg.locator("aside[aria-label=Reglas]").count(), 1, "en ventana angosta Reglas se abre como panel lateral");
    const info = await scrollInfo();
    assert.ok(await chipsInView(), `desplegado con solo «Límites»: los chips se ven (${info.body})`);
    void info;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, "sin desplazamiento horizontal");
    const carousel = await page.locator("[data-carousel]").evaluate((el) => ({ w: el.offsetWidth - el.clientWidth, h: el.offsetHeight - el.clientHeight }));
    assert.deepEqual(carousel, { w: 0, h: 0 }, "los chips no muestran barra de desplazamiento");
  });
});

describe("panel de reglas: cada sección y cada regla", { skip }, () => {
  it("abrir una sección cierra la anterior, sin saltos, y deja la cabecera a la vista", async () => {
    await resize(900, 640);
    await load({ rulesOpen: ["limits"], rulesPanelOpen: true });
    for (const [name, shotId] of [["Orden y duplicados", "203-reglas-orden"], ["Salida", "204-reglas-salida"], ["Extras", "205-reglas-extras"]]) {
      const samples = await page.evaluate(sampleHeaderTop, name);
      // La cabecera sube porque la sección anterior se pliega: de forma monótona y con posiciones intermedias (animada, no un salto).
      const rises = samples.slice(1).every((v, i) => v <= samples[i] + 1);
      const travel = samples[0] - samples[samples.length - 1];
      const between = new Set(samples.filter((v) => v < samples[0] - 2 && v > samples[samples.length - 1] + 2)).size;
      assert.ok(rises, `${name}: la cabecera no retrocede (${samples.join(",")})`);
      assert.ok(travel < 20 || between >= 2, `${name}: se anima, no salta (${travel}px en ${between} posiciones intermedias)`);
      assert.equal(await header(name).getAttribute("aria-expanded"), "true");
      assert.equal(await panel().locator("h3 button[aria-expanded=true]").count(), 1, "solo una sección abierta");
      const r = await header(name).boundingBox();
      const a = await panel().boundingBox();
      assert.ok(r.y >= a.y - 1 && r.y + r.height <= a.y + a.height + 1, `${name}: la cabecera queda dentro del panel`);
      await shot(shotId);
    }
    await sleep(500);
    const first = await panel().evaluate(() => document.getElementById("reglas-cuerpo").scrollTop);
    await sleep(400);
    assert.equal(await panel().evaluate(() => document.getElementById("reglas-cuerpo").scrollTop), first, "el desplazamiento se estabiliza");
  });

  it("una regla de cada sección llega al plan y a la unión real", async () => {
    await resize(900, 900);
    const files = await load(ONLY_LIMITS, 3);
    // Límites: 1 página por lote → un lote por factura de una página.
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await closeRulesSheet();
    await joinButton().waitFor();
    const lotsBefore = await joinButton().innerText();
    assert.match(lotsBefore, /Unir \d+ lotes?/);
    await ensureRulesVisible();
    // Orden y duplicados: el resumen plegado lo refleja.
    await header("Orden y duplicados").click();
    await choose("Orden", "Alfabético");
    await panel().getByRole("switch", { name: /Verificar duplicados/ }).click();
    await shot("206-reglas-select-desplegado-tras-elegir");
    // Salida: nombre del lote y destino.
    await header("Salida").click();
    await page.getByLabel("Nombre del lote").fill("Reglas_{n:2}");
    // Extras: resumen de la corrida.
    await header("Extras").click();
    await panel().getByRole("switch", { name: /Guardar también un resumen/ }).click();
    await header("Límites").click(); // abrir «Límites» pliega «Extras» y deja ver su resumen
    await waitFor(async () => /resumen/.test(await header("Extras").innerText()), "resumen de «Extras»");
    assert.match(await header("Orden y duplicados").innerText(), /Alfabético · verifica duplicados/);
    await closeRulesSheet();
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    const out = listDir(DEST);
    assert.ok(out.some((f) => /^Reglas_\d\d.*\.pdf$/.test(f)), `el nombre del lote sale en la unión real (${out.join(", ")})`);
    assert.ok(out.some((f) => /^Resumen.*\.csv$/.test(f)) || listDir(`${DEST}`).some((f) => /Resumen/.test(f)), "el resumen se guardó");
    assert.equal(names(files).length, 3);
    await shot("207-reglas-resultado-900x900");
  });

  it("los chips de límites rápidos aplican el mismo límite y el «?» muestra su explicación", async () => {
    await resize(900, 900);
    await load(ONLY_LIMITS, 2);
    await page.getByRole("radio", { name: "25 págs" }).click();
    assert.equal(await page.getByLabel("Máx. páginas por lote").inputValue(), "25");
    await page.getByRole("radio", { name: "10 MB" }).click();
    assert.equal(await page.getByLabel("Máx. peso por lote (MB)").inputValue(), "10");
    await panel().getByRole("button", { name: "Más opciones" }).click();
    await panel().getByRole("button", { name: /Ayuda: holgura/ }).focus();
    await page.getByRole("tooltip").waitFor();
    assert.match(await page.getByRole("tooltip").innerText(), /Se reserva este margen/);
  });
});

describe("panel de reglas: ancho estable y movimiento reducido", { skip }, () => {
  it("el ancho de la columna principal y del panel es el mismo vacío, con archivos y con resultado", async () => {
    await resize(1280, 800);
    const widths = () =>
      page.evaluate(() => {
        const g = document.querySelector("[data-testid=batch-layout]").getBoundingClientRect();
        const r = document.querySelector("aside[aria-label=Reglas]");
        return { main: Math.round(g.width), left: Math.round(g.left), rules: r ? Math.round(r.getBoundingClientRect().width) : null };
      });
    await resetApp(ONLY_LIMITS);
    const empty = await widths();
    await drop(copyReal(2));
    await joinButton().waitFor();
    assert.deepEqual(await widths(), empty);
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 90000 });
    assert.deepEqual(await widths(), { ...empty, rules: null }, "con resultado el contenedor mide igual y el panel no se muestra");
    await shot("208-reglas-ancho-resultado-1280x800");
  });

  it("con «reducir movimiento» abrir una sección es instantáneo", async () => {
    await resize(900, 640);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await load(ONLY_LIMITS, 2);
    await header("Salida").click();
    await waitFor(async () => (await page.getByLabel("Nombre del lote").count()) > 0, "contenido de «Salida»");
    const a = await page.getByLabel("Nombre del lote").boundingBox();
    await sleep(60);
    const b = await page.getByLabel("Nombre del lote").boundingBox();
    assert.ok(Math.abs(a.y - b.y) < 2, "sin animación: el contenido ya está en su sitio");
  });
});
