// P10 (spec parciales-de-robustez §3.10): rastreador de objetivos táctiles. Recorre las pantallas y estados de la aplicación en
// tema claro y oscuro y a 1200×780 y 720×560; de cada elemento interactivo visible mide max(caja visible, caja del ::after) y falla
// si alguno mide < 40 px en alguna dimensión (salvo la lista blanca: data-hit="inline", barras de desplazamiento, asas de Resizable).
// El informe lista nombre accesible y selector. Usa PDFs sintéticos (makeInput), no necesita el corpus de facturas reales.
//
// La «hoja de páginas en blanco» (spec C) ya se mide en el paso 9b. PENDIENTE (aún no existe en la app): «vigilancia de carpeta»;
// cuando se implemente (spec P5), añadir su paso para completar las 12 pantallas del §3.10.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { drop, joinButton, makeInput, page, resetApp, ROOT, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { closeRulesSheet, ensureRulesVisible, restoreViewport, viewport } from "./ui-helpers.mjs";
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

  // 3. menú contextual abierto sobre un documento
  await page.locator("[data-row]").first().click({ button: "right", position: { x: 30, y: 10 } });
  await page.getByRole("menu").first().waitFor();
  await measure(`${tag} · menú contextual`);
  await page.keyboard.press("Escape");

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
  await go(5, "Ajustes");
  await measure(`${tag} · ajustes`);
  await page.keyboard.press("Control+2");
  await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
  await measure(`${tag} · ayuda`);
  await page.getByRole("button", { name: /Primeros pasos/ }).first().click();
  await page.getByText(/Elige/).first().waitFor();
  await measure(`${tag} · ayuda (tema)`);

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
