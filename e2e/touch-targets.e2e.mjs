// P10 (spec parciales-de-robustez §3.10): rastreador de objetivos táctiles. Recorre las pantallas y estados de la aplicación en
// tema claro y oscuro y a 1200×780 y 720×560; de cada elemento interactivo visible (todos los roles de control, asas de arrastre y
// todo lo que se alcanza con el tabulador: ver INTERACTIVE) mide max(caja visible, caja del ::after) y falla si alguno mide < 40 px
// en alguna dimensión (salvo la lista blanca: data-hit="inline", barras de desplazamiento, asas de Resizable).
// El informe lista nombre accesible y selector. Usa PDFs sintéticos (makeInput), no necesita el corpus de facturas reales.
//
// Pantallas: vacío, plan con Reglas (y «Más opciones»), lista con orden manual (asas), menú lateral alternado, menú contextual,
// detalles del documento, rejilla, paleta, ejecución, resultado, historial y su detalle, perfiles (vacío y con un perfil), ajustes,
// ayuda (índice y tema), vigilancia (configurada y activa, con el indicador de la barra lateral), pendientes, páginas en blanco
// (aviso y hoja), bienvenida y el laboratorio de ejemplos de la Ayuda (inicio, documento seleccionado, cada pestaña y resultado).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { choose, DEST, drop, joinButton, makeInput, page, resetApp, ROOT, shot, sleep, stubDialogs, useApp, waitFor, WORK, writeStore } from "./harness.mjs";
import { closeRulesSheet, ensureRulesVisible, restoreViewport, viewport } from "./ui-helpers.mjs";
import { lab, queueCard, tab, toEnd } from "./laboratorio-comun.mjs";
import { collectTargets, findViolations, formatReport, INTERACTIVE, WHITELIST } from "./touch-measure.mjs";

useApp();
afterEach(async () => {
  await restoreViewport();
  await page.evaluate(() => localStorage.removeItem("theme")).catch(() => {});
});

const SIZES = [
  [1200, 780],
  [720, 560],
];
const THEMES = ["light", "dark"];
const problems = [];

async function measure(label) {
  // Deja asentar transiciones de entrada antes de medir.
  await sleep(350);
  const records = await page.evaluate(collectTargets, { interactive: INTERACTIVE, whitelist: WHITELIST });
  const bad = findViolations(records);
  process.stdout.write(`${formatReport(label, bad)} (de ${records.length} elementos)\n`);
  if (bad.length) problems.push(formatReport(label, bad));
}

const heading = (name) => page.getByRole("heading", { level: 1, name });
const go = async (n, title) => {
  await page.keyboard.press(`Control+${n}`);
  await heading(title).waitFor();
};
const files = (names, pages = 2) => makeInput(names.map((name) => ({ name, pages })));

async function loadDocs(list) {
  await drop(list);
  for (const f of list) await page.getByText(path.basename(f), { exact: true }).first().waitFor({ timeout: 30000 });
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 30000);
}

/** Cierra diálogos y hojas abiertos con Esc (el primero puede cerrar solo un tooltip). */
async function closeDialogs() {
  for (let i = 0; i < 4 && (await page.getByRole("dialog").count()) > 0; i++) {
    await page.keyboard.press("Escape");
    await sleep(250);
  }
  await page.getByRole("dialog").waitFor({ state: "detached" });
}

/** Reglas con «Más opciones» desplegado y lista con orden manual (asas de arrastre en cada fila). */
async function rulesAndManualOrder(tag) {
  await ensureRulesVisible();
  await page.getByRole("button", { name: "Más opciones" }).first().click();
  await measure(`${tag} · reglas con más opciones`);
  await choose("Orden", "Manual (subir y bajar cada fila)");
  // Mientras el desplegable se cierra, Radix oculta el resto a la accesibilidad (y el panel de Reglas no se encontraría para cerrarlo).
  await page.getByRole("listbox").waitFor({ state: "detached" });
  await closeRulesSheet();
  await page.locator("[data-drag-handle]").first().waitFor();
  await measure(`${tag} · lista con orden manual (asas de arrastre)`);
}

/** El menú lateral en su otro estado (expandido en ventana ancha; panel en ventana angosta) y vuelta atrás. */
async function sidebarToggled(tag) {
  const toggle = page.getByRole("button", { name: "Plegar o expandir el menú" });
  await toggle.click();
  await measure(`${tag} · menú lateral alternado`);
  if ((await page.getByRole("dialog").count()) > 0) await closeDialogs();
  else await toggle.click();
}

/** Menú contextual sobre un documento y, desde él, el panel de detalles del documento. */
async function contextMenuAndDetails(tag) {
  await page.locator("[data-row]").first().click({ button: "right", position: { x: 30, y: 10 } });
  await page.getByRole("menu").first().waitFor();
  await measure(`${tag} · menú contextual`);
  await page.getByRole("menuitem", { name: "Detalles…" }).click();
  await page.getByRole("region", { name: /^Detalles de doc_/ }).waitFor();
  await measure(`${tag} · detalles del documento`);
  await closeDialogs();
}

/** Perfiles con un perfil guardado (sus acciones: aplicar, renombrar, borrar…). */
async function profilesWithOne(tag) {
  await page.getByRole("textbox", { name: "Nombre del perfil nuevo" }).fill("Perfil táctil");
  await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
  await page.getByRole("list", { name: "Perfiles" }).getByText("Perfil táctil", { exact: true }).waitFor();
  await measure(`${tag} · perfiles con un perfil`);
}

/** Carpeta vigilada configurada y después vigilando (botón Detener e indicador permanente en la barra lateral). */
async function watchFolder(tag) {
  const inbox = fs.mkdtempSync(path.join(WORK, "vigilada-"));
  fs.mkdirSync(DEST, { recursive: true });
  writeStore("watch", { schemaVersion: 1, config: { folder: "", recursive: true, profileId: "default", quietSecs: 5, minDocs: 1, maxWaitMins: 0, notify: false, autostart: false, dest: DEST } });
  await page.reload();
  await page.getByText(/Arrastra tus PDFs o una carpeta/).first().waitFor({ timeout: 60000 });
  await go(6, "Carpeta vigilada");
  await stubDialogs({ open: inbox });
  await page.getByRole("button", { name: "Elegir… Carpeta a vigilar" }).click();
  await page.getByText(inbox, { exact: true }).waitFor();
  await measure(`${tag} · vigilancia configurada`);
  await page.getByRole("button", { name: "Vigilar ahora" }).click();
  await page.getByRole("button", { name: "Detener" }).first().waitFor();
  await measure(`${tag} · vigilando`);
  await page.getByRole("button", { name: "Detener" }).first().click();
  await page.getByRole("button", { name: "Vigilar ahora" }).waitFor();
}

async function scenario(tag) {
  // 1. vacío
  await measure(`${tag} · vacío`);

  // 2. plan (con el panel de Reglas visible) y rejilla
  const docs = files(Array.from({ length: 30 }, (_, i) => `doc_${String(i + 1).padStart(2, "0")}.pdf`), 1);
  await loadDocs(docs);
  await ensureRulesVisible();
  await measure(`${tag} · plan con Reglas`);
  await closeRulesSheet();
  await measure(`${tag} · plan`);
  await rulesAndManualOrder(tag);
  await sidebarToggled(tag);

  // 3. menú contextual abierto sobre un documento y detalles del documento
  await contextMenuAndDetails(tag);

  // 4. rejilla de miniaturas
  await page.getByRole("radio", { name: "Miniaturas", exact: true }).evaluate((el) => el.click());
  await page.locator('[data-testid="lot-grid"]').waitFor();
  await measure(`${tag} · rejilla`);
  await page.getByRole("radio", { name: "Lista", exact: true }).evaluate((el) => el.click());

  // 5. diálogo (paleta de comandos)
  await page.keyboard.press("Control+K");
  await page.getByRole("dialog").waitFor();
  await measure(`${tag} · diálogo (paleta)`);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });

  // 6. ejecución (en pausa, para que dure) y resultado
  await ensureRulesVisible();
  await page.getByLabel("Máx. páginas por lote").fill("1");
  await closeRulesSheet();
  await page.getByText(/Lote 30 ·/).waitFor();
  await joinButton().click();
  await page.getByRole("button", { name: "Pausar" }).click({ timeout: 30000 });
  await page.getByText(/En pausa/).waitFor();
  await measure(`${tag} · ejecución`);
  await page.getByRole("button", { name: "Reanudar" }).click();
  await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
  await measure(`${tag} · resultado`);

  // 7. historial y detalle (la unión recién hecha ya está en el historial)
  await go(4, "Historial");
  const list = page.getByRole("list", { name: "Ejecuciones" }).getByRole("listitem");
  await list.first().waitFor();
  await measure(`${tag} · historial`);
  await list.first().click();
  await page.getByRole("region", { name: "Detalle de la ejecución" }).waitFor();
  await measure(`${tag} · detalle de historial`);

  // 8. perfiles, ajustes, ayuda (índice y tema)
  await go(3, "Perfiles");
  await measure(`${tag} · perfiles`);
  await profilesWithOne(tag);
  await go(5, "Ajustes");
  await measure(`${tag} · ajustes`);
  await page.keyboard.press("Control+2");
  await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
  await measure(`${tag} · ayuda`);
  await page.getByRole("button", { name: /Primeros pasos/ }).first().click();
  await page.getByText(/Elige/).first().waitFor();
  await measure(`${tag} · ayuda (tema)`);

  // 8b. carpeta vigilada (spec G)
  await watchFolder(tag);

  // 9. con pendientes (una protegida y una dañada)
  await resetApp();
  const pend = makeInput([
    { name: "ok_1.pdf", pages: 2 },
    { name: "ok_2.pdf", pages: 2 },
    { name: "protegida.pdf", pages: 2, encrypt: "clave-e2e" },
    { name: "dañada.pdf", pages: 3, damage: true },
  ]);
  await drop(pend);
  await page.getByText("protegida.pdf", { exact: true }).first().waitFor({ timeout: 30000 });
  await sleep(1500);
  await measure(`${tag} · con pendientes`);

  // 9b. hoja de revisión de páginas en blanco (con miniaturas por página) y su aviso en la lista
  await resetApp({ blankAction: "omit" });
  const scan = makeInput([{ name: "escaneado.pdf", pages: 8, blank: [2, 5], link: [7] }]);
  await drop(scan);
  await page.getByRole("button", { name: /^Revisar páginas en blanco/ }).waitFor({ timeout: 60000 });
  await measure(`${tag} · aviso de páginas en blanco`);
  await page.getByRole("button", { name: /^Revisar páginas en blanco/ }).click();
  await page.getByTestId("blank-sheet").waitFor();
  await page.getByRole("checkbox", { name: "Omitir página 2" }).waitFor();
  await measure(`${tag} · hoja de páginas en blanco`);
  await page.keyboard.press("Escape");
  await page.getByTestId("blank-sheet").waitFor({ state: "detached" });

  // 10. bienvenida (primera vez)
  await resetApp({ onboarded: false });
  await page.getByRole("dialog").waitFor();
  await measure(`${tag} · bienvenida paso 1`);
  await page.getByRole("dialog").getByRole("button", { name: "Siguiente" }).click();
  await measure(`${tag} · bienvenida paso 2`);
  await page.getByRole("dialog").getByRole("button", { name: "Siguiente" }).click();
  await measure(`${tag} · bienvenida paso 3`);
}

describe("objetivo táctil >= 40 px en toda la interfaz (P10)", () => {
  for (const [w, h] of SIZES) {
    for (const theme of THEMES) {
      it(`${w}×${h} ${theme === "light" ? "claro" : "oscuro"}`, { timeout: 600000 }, async () => {
        await viewport(w, h);
        await page.evaluate((t) => localStorage.setItem("theme", t), theme);
        await resetApp();
        const before = problems.length;
        await scenario(`${w}×${h} ${theme}`);
        if (problems.length > before) {
          await shot(`211-objetivo-tactil-${w}x${h}-${theme}`);
          fs.mkdirSync(path.join(ROOT, "e2e", "artifacts"), { recursive: true });
          fs.writeFileSync(path.join(ROOT, "e2e", "artifacts", `211-objetivo-tactil-${w}x${h}-${theme}.txt`), problems.slice(before).join("\n"), { flag: "w" });
        }
        assert.deepEqual(problems.slice(before), [], "0 incumplimientos de objetivo táctil (ver el informe)");
      });
    }
  }
});

/** Laboratorio de ejemplos (Ayuda → «Ejemplos de lotes»): inicio, con un documento seleccionado, «Adelantar» y el resultado final. */
async function labScenario(tag) {
  await page.keyboard.press("Control+2");
  await heading("Ayuda").waitFor();
  await page.getByRole("button", { name: /Ejemplos de lotes/ }).first().click();
  await lab().waitFor();
  await measure(`${tag} · ejemplos (inicio)`);
  await queueCard("A").click();
  await measure(`${tag} · ejemplos (documento seleccionado)`);
  await tab("adelantar").click();
  await toEnd();
  await measure(`${tag} · ejemplos (adelantar, resultado)`);
  for (const id of ["peso", "grande", "ultimo"]) {
    await tab(id).click();
    await measure(`${tag} · ejemplos (${id})`);
  }
}

describe("objetivo táctil >= 40 px en el laboratorio de ejemplos", () => {
  for (const [w, h] of SIZES) {
    for (const theme of THEMES) {
      it(`${w}×${h} ${theme === "light" ? "claro" : "oscuro"}`, { timeout: 120000 }, async () => {
        await viewport(w, h);
        await page.evaluate((t) => localStorage.setItem("theme", t), theme);
        await resetApp();
        const before = problems.length;
        await labScenario(`${w}×${h} ${theme}`);
        assert.deepEqual(problems.slice(before), [], "0 incumplimientos de objetivo táctil en «ejemplos» (ver el informe)");
      });
    }
  }
});
