// Utilidades de pantalla del e2e del laboratorio de ejemplos (Ayuda → «Ejemplos de lotes»).
import assert from "node:assert/strict";
import { page, resetApp, waitFor } from "./harness.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";
import { helpui, setLang, t, TOPIC } from "./laboratorio-referencia.mjs";

// ---------------------------------------------------------------------------------------------------------------------------------
// Utilidades de la pantalla
// ---------------------------------------------------------------------------------------------------------------------------------
export const errors = [];
/** Engancha la escucha de errores de consola (se llama una vez por archivo, dentro de un `before`). */
let watched = null;
export const watchConsole = () => {
  if (watched === page) return;
  watched = page;
  // Aviso de React dev («script tag while rendering») que sale UNA vez en cada carga de la app, antes de abrir la Ayuda (preexistente,
  // ajeno al laboratorio): se excluye para que esta prueba detecte lo que el laboratorio añada.
  const KNOWN = /Encountered a script tag while rendering React component/;
  page.on("console", (m) => m.type() === "error" && !KNOWN.test(m.text()) && errors.push(`console: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
};
export const cleanUp = async () => {
  await restoreViewport();
  await page.evaluate(() => localStorage.removeItem("theme")).catch(() => {});
};

export const lab = () => page.locator("section[tabindex='0']").filter({ has: page.getByRole("tablist") });
export const stage = () => lab().getByRole("group", { name: t("stage.aria") });
export const tab = (id) => lab().getByRole("tab", { name: t(`tab.${id}`), exact: true });
export const queueCards = () => stage().locator("button[aria-pressed][aria-label]");
export const queueCard = (name) => stage().locator(`button[aria-pressed][aria-label^="${t("card.aria", { name, size: "" }).trim()}"]`);
export const status = () => lab().getByRole("status");
export const play = () => lab().getByRole("button", { name: t("play"), exact: true });
export const pause = () => lab().getByRole("button", { name: t("pause"), exact: true });
export const segments = () => lab().getByRole("group", { name: t("steps"), exact: true }).getByRole("button");

/** Configura idioma y tema, recarga y abre la Ayuda → «Ejemplos de lotes» (por el índice o por la búsqueda). */
export async function openLab({ language = "es", theme = "light", search = false, w = 1200, h = 780, reduced = null } = {}) {
  watchConsole();
  setLang(language);
  await viewport(w, h);
  await page.emulateMedia({ reducedMotion: reduced });
  await page.evaluate((th) => localStorage.setItem("theme", th), theme);
  await resetApp({ language });
  await page.keyboard.press("Control+2");
  await page.getByRole("heading", { level: 1, name: helpui("title") }).waitFor();
  if (search) {
    await page.getByRole("textbox", { name: helpui("search") }).fill(language === "es" ? "laboratorio" : "batch");
    await page.getByRole("textbox", { name: helpui("search") }).fill(TOPIC().split(" ")[0]);
  }
  await page.getByRole("button", { name: new RegExp(TOPIC()) }).first().click();
  await lab().waitFor();
  await lab().getByRole("tab").first().waitFor();
}

/** Los lotes del resultado (suma de cada uno) leídos de las insignias. */
export async function resultLots() {
  await lab().locator("ul > li").first().waitFor({ timeout: 60000 });
  const items = await lab().locator("ul > li").allInnerTexts();
  return items.map((s) => Number.parseFloat(s.split("·")[1].match(/[\d.,]+/)[0].replace(",", ".")));
}
export const fileCount = async () => Number((await lab().getByText(new RegExp(t("result", { count: 0 }).replace("0", "\\d+"))).innerText()).match(/\d+/)[0]);

export async function speed2() {
  await lab().getByRole("button", { name: t("speedHint", { v: 2 }), exact: true }).click().catch(async () => {
    await lab().getByRole("radio", { name: t("speedHint", { v: 2 }), exact: true }).click();
  });
}
/** Reproduce a 2× hasta el final (el resultado aparece solo al terminar). */
export async function playToEnd() {
  await speed2();
  await play().click();
  await lab().locator("ul > li").first().waitFor({ timeout: 90000 });
  await play().waitFor();
}
export const toEnd = async () => segments().last().click();
export const stepLabel = () => lab().getByText(new RegExp(t("stepOf", { n: "\\d+", total: "\\d+" }))).first().innerText();
export const near = (a, b, msg) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.051), `${msg}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const statBox = (label) => lab().locator("div.rounded-xl.min-w-0").filter({ hasText: new RegExp(`^\s*${label}`, "i") });
/** Texto de una tarjeta del resumen (sin cifras: NumberFlow las pinta en su sombra) y sus cifras actuales, una por contador. */
export const statCard = async (label) => (await statBox(label).innerText()).replace(/s+/g, " ");
export const statNumbers = (label) =>
  statBox(label).evaluate((box) => [...box.querySelectorAll("number-flow-react")].map((n) => [...n.shadowRoot.querySelectorAll("[part~=integer-digit] > .digit__num:not([inert])")].map((d) => d.textContent).join("")));
export const capGroup = (unit) => lab().getByRole("group", { name: t(`cap.${unit}`) });
export const lotsIn = () => stage().locator("[data-lot]");
export const scrollLab = (where) => lab().evaluate((el, w) => el.scrollIntoView({ block: w }), where);

