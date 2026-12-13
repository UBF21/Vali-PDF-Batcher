// Idioma English de punta a punta sobre la ventana REAL (Tauri + motor Rust) y facturas reales del corpus (copias):
// todas las pantallas sin español residual, «Automático» que sigue al idioma del sistema (simulado), unión en inglés con
// reporte CSV (dialecto `,`, columnas estables), Resumen y Pendientes en inglés, notificación en inglés, error del motor
// traducido y ayuda en inglés. Los textos de referencia salen de los catálogos reales (src/locales).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, choose, DEST, drop, forceFocus, listDir, notifyCalls, page, pageStream, pageStrings, pagesOf, resetApp, shot, useApp, waitFor } from "./harness.mjs";
import { copies, corpus, variants } from "./lote-b.mjs";
import { restoreViewport, viewport } from "./ui-helpers.mjs";

useApp();

const skip = corpus.length < 6 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const catalog = (l) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "src", "locales", `${l}.json`), "utf8"));
const flat = (o, p = "", r = {}) => {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "object") flat(v, `${p}${k}.`, r);
    else r[`${p}${k}`] = v;
  }
  return r;
};
const ES = flat(catalog("es"));
const EN = flat(catalog("en"));
/** Textos del catálogo español que NO son iguales en inglés y no llevan variables: si salen en pantalla, quedó español. */
const SPANISH_ONLY = [...new Set(Object.keys(ES).filter((k) => !k.startsWith("engine.raw") && ES[k] !== EN[k] && !ES[k].includes("{{") && ES[k].trim().length >= 5).map((k) => ES[k].trim()))];
const SPANISH_CHARS = /[áéíóúñ¿¡«»]/i;
/** Datos del usuario o identificadores estables que pueden aparecer tal cual en cualquier idioma. */
const STABLE = /\.pdf|\.csv|[A-Za-z]:\\|[A-Za-z]:\/|Español|Unidos|Procesados|Lote_|Reporte_|Resumen_|Pendientes_|\{paginas\}|\{fecha\}|\{peso\}|\{primero\}|\{ultimo\}|\{carpeta\}|\{hora\}/;

/** Textos visibles + aria-label/title/placeholder de TODA la página (también portales y diálogos). */
async function visibleStrings() {
  return page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    }
    document.querySelectorAll("[aria-label],[title],[placeholder],[alt]").forEach((el) => {
      for (const a of ["aria-label", "title", "placeholder", "alt"]) {
        const v = el.getAttribute(a)?.trim();
        if (v) out.push(v);
      }
    });
    return out;
  });
}

/** Cadenas que delatan español en pantalla. */
async function spanishResidue() {
  const found = [];
  for (const s of await visibleStrings()) {
    if (STABLE.test(s)) continue;
    if (SPANISH_CHARS.test(s)) found.push(s);
    else if (SPANISH_ONLY.some((es) => s.includes(es))) found.push(s);
  }
  return [...new Set(found)];
}
const expectEnglish = async (label) => assert.deepEqual(await spanishResidue(), [], `${label}: español residual en pantalla`);

/** Fuerza los idiomas del navegador (simula el idioma de Windows) en las próximas cargas; `null` los restaura. */
async function systemLanguages(langs) {
  await page.evaluate((l) => (l ? localStorage.setItem("__langs", JSON.stringify(l)) : localStorage.removeItem("__langs")), langs);
}
const INIT = () => {
  try {
    const raw = localStorage.getItem("__langs");
    if (!raw) return;
    const langs = JSON.parse(raw);
    Object.defineProperty(navigator, "languages", { get: () => langs, configurable: true });
    Object.defineProperty(navigator, "language", { get: () => langs[0], configurable: true });
  } catch {
    /* sin simulación */
  }
};

async function checkSystem(langs, heading, lang) {
  await systemLanguages(langs);
  await page.reload();
  await page.getByRole("heading", { name: heading }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), lang, `lang para ${langs}`);
  assert.equal(settingsFile().language, "system", "la preferencia sigue siendo «Automático»");
}

/** Recorta sin elipsis: elementos con overflow oculto cuyo contenido no cabe y no tienen «…» (texto largo del inglés que se corta). */
const clipped = () =>
  page.evaluate(() => {
    const out = [];
    const page = document.documentElement;
    if (page.scrollWidth > window.innerWidth + 1) out.push(`PAGE scrollWidth ${page.scrollWidth} > ${window.innerWidth}`);
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (!(el.textContent ?? "").trim() || el.children.length > 0 || cs.display === "none" || cs.visibility === "hidden" || el.clientWidth <= 1) continue;
      const hides = cs.overflowX === "hidden" || cs.overflowX === "clip";
      if (hides && cs.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.closest("[data-radix-scroll-area-viewport]")) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 50)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return out;
  });

const mergeButton = () => page.getByRole("button", { name: /^Merge/ });
const newBatch = () => page.getByRole("button", { name: "New batch" });

describe("English de punta a punta", { skip }, () => {
  it("con el idioma guardado en English todas las pantallas salen sin español residual", async () => {
    await resetApp({ language: "en" });
    await page.addInitScript(INIT);
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
    await page.getByRole("heading", { name: "New batch" }).waitFor();
    await expectEnglish("Lotes vacío");
    await shot("177-lotes-en-ingles");
    for (const [key, heading] of [["Control+2", "Help"], ["Control+3", "Profiles"], ["Control+4", "History"], ["Control+5", "Settings"]]) {
      await page.keyboard.press(key);
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      await expectEnglish(`vista ${heading}`);
    }
    await shot("176-ajustes-idioma-en");
    // Tema claro y oscuro: el texto no cambia de idioma.
    await page.keyboard.press("Control+1");
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog").waitFor();
    await expectEnglish("paleta de comandos");
    assert.ok((await visibleStrings()).some((s) => /Language: English/.test(s)), "la paleta ofrece «Language: …»");
    await page.keyboard.press("Escape");
  });

  it("la ayuda en inglés: temas y pasos sin español", async () => {
    await resetApp({ language: "en" });
    await page.keyboard.press("Control+2");
    await page.getByRole("heading", { level: 1, name: "Help" }).waitFor();
    await shot("178-ayuda-en");
    const topic = page.getByRole("button", { name: /Getting started/ }).first();
    await topic.click();
    await page.getByText(/Drag them onto the window/).first().waitFor();
    await expectEnglish("tema Primeros pasos");
    await shot("179-ayuda-tema-en");
  });

  it("unir en inglés: pantallas, reporte con coma y columnas estables, pendientes, resumen, índice y notificación", async () => {
    const files = copies([0, 1, 2, 3]);
    const { locked, broken } = variants();
    await resetApp({ language: "en", indexSheet: true, summary: true, notifyOnFinish: true });
    await drop([...files, locked, broken]);
    for (const f of [...files, locked, broken]) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await mergeButton().isEnabled()) === true, "el botón Merge queda habilitado");
    const text = (await visibleStrings()).join("\n");
    for (const phrase of ["Protected", "Damaged", "Merge 1 batch", "Select all"]) assert.ok(text.includes(phrase), `en pantalla: ${phrase}`);
    await expectEnglish("lista con pendientes");
    await shot("180-lotes-lista-en");
    await forceFocus(false);
    await mergeButton().click();
    await page.getByRole("heading", { name: "Merge finished with warnings" }).waitFor({ timeout: 120000 });
    await expectEnglish("resultado con avisos");
    await shot("181-resultado-en");

    // Reporte_ con «,» y columnas idénticas a las españolas.
    const csv = (prefix) => listDir(DEST).filter((f) => f.startsWith(prefix) && f.endsWith(".csv"));
    const [report] = csv("Reporte_");
    assert.ok(report && /^Reporte_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}(-\d{2})?\.csv$/.test(report), "el nombre del reporte es estable");
    const raw = fs.readFileSync(path.join(DEST, report), "utf8");
    const [headerLine, ...rows] = raw.slice(1).split("\r\n").filter(Boolean);
    assert.equal(
      headerLine,
      ["lote", "archivo_salida", "orden_en_lote", "orden_original", "documento", "ruta_original", "paginas", "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "sha256", "estado", "nota", "destino_original"].map((c) => `"${c}"`).join(","),
      "mismas columnas y separador «,» en inglés",
    );
    assert.ok(rows.length >= 4);
    assert.ok(rows.some((r) => r.includes('"Sealed"')), "estado en inglés");
    assert.ok(!rows.some((r) => r.includes('"Sellado"')), "sin estado en español");
    assert.ok(rows.some((r) => r.includes("has an index sheet")), "nota en inglés (hoja índice)");
    // Pendientes_ con el motivo en inglés.
    const [pending] = csv("Pendientes_");
    assert.ok(pending, "hay Pendientes_");
    const pendingRaw = fs.readFileSync(path.join(DEST, pending), "utf8");
    assert.match(pendingRaw, /Protected|Needs a password/);
    assert.match(pendingRaw, /Damaged/);
    assert.ok(!/Protegido|Dañado|contraseña/.test(pendingRaw), "sin motivos en español");
    // Resumen_ con etiquetas del idioma.
    const [summary] = csv("Resumen_");
    assert.ok(summary, "hay Resumen_");
    const summaryRaw = fs.readFileSync(path.join(DEST, summary), "utf8");
    assert.match(summaryRaw, /Alphabetical|Natural|Modified date|Created date/);
    assert.match(summaryRaw, /All in one folder/);
    assert.match(summaryRaw, /"yes"|"no"/);
    assert.ok(!/Alfab|Natural \(|Todos en una carpeta|"sí"/.test(summaryRaw), "sin etiquetas en español");
    // Notificación en inglés (la ventana no tenía el foco).
    await waitFor(async () => (await notifyCalls()).length === 1, "una notificación enviada");
    const [n] = await notifyCalls();
    assert.equal(n.title, "Merge finished with warnings");
    assert.match(n.body, /^1 batch merged\./);
    assert.ok(!/[áéíóúñ]/.test(`${n.title} ${n.body}`));
    // Hoja índice: el PDF de salida tiene una página más que el contenido (la hoja índice) y el CSV lo dice en inglés.
    const lotPdfs = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.ok(lotPdfs.length >= 1);
    const out = path.join(DEST, lotPdfs[0]);
    assert.equal(pagesOf(out), files.reduce((n, f) => n + pagesOf(f), 0) + 1, "una página más: la hoja índice");
    const sheet = pageStrings(pageStream(out, 1));
    assert.deepEqual(sheet.slice(0, 2), ["Contents", path.basename(out, ".pdf")], "la hoja índice: título «Contents» y nombre del lote");
    assert.ok(sheet.includes("Document") && sheet.includes("Page"), "encabezados de columna en inglés");
    assert.ok(!sheet.some((x) => /Índice|Documento|Página|continuaci/.test(x)), "sin español en la hoja índice");
    for (const f of files) assert.ok(sheet.includes(path.basename(f, ".pdf")), `el índice nombra ${path.basename(f)}`);
    // Historial de la ejecución en inglés.
    await page.keyboard.press("Control+4");
    await page.getByRole("heading", { level: 1, name: "History" }).waitFor();
    await expectEnglish("historial con la ejecución");
    await shot("182-historial-en");
  });

  it("un error del motor se traduce: plantilla de nombre con una llave sin cerrar", async () => {
    const files = copies([0, 1]);
    await resetApp({ language: "en" });
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    const box = page.getByLabel("Batch name", { exact: true });
    await box.waitFor();
    await box.fill("Lote_{n");
    await page.getByText(/closing brace/i).first().waitFor().catch(async (e) => { throw new Error(`${e.message}
${(await visibleStrings()).join(" | ")}`); });
    assert.ok(!(await visibleStrings()).some((s) => /llave|Falta/.test(s)), "el error no sale en español");
  });

  it("cambiar de idioma en caliente conserva el lote y se guarda; volver a Español restaura todo", async () => {
    const files = copies([0, 1, 2]);
    await resetApp({ language: "es" });
    await drop(files);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await page.keyboard.press("Control+5");
    await page.getByRole("heading", { level: 1, name: "Ajustes" }).waitFor();
    const started = Date.now();
    await choose("Idioma de la aplicación", "English");
    await page.getByRole("heading", { level: 1, name: "Settings" }).waitFor();
    assert.ok(Date.now() - started < 3000, "el cambio es inmediato");
    await waitFor(() => settingsFile().language === "en", "el idioma queda guardado");
    await page.keyboard.press("Control+1");
    await mergeButton().waitFor();
    await waitFor(async () => (await page.locator("[data-row]").count()) === 3, "el lote cargado se conserva (3 filas)");
    await expectEnglish("lote conservado tras el cambio");
    // Sobrevive a un reinicio de la interfaz.
    await page.reload();
    await page.getByRole("heading", { name: "New batch" }).waitFor();
    // Y se puede volver.
    await page.keyboard.press("Control+5");
    await choose("App language", "Español");
    await page.getByRole("heading", { level: 1, name: "Ajustes" }).waitFor();
    await waitFor(() => settingsFile().language === "es", "vuelve a español");
    await page.keyboard.press("Control+1");
    await page.getByRole("heading", { name: "Nuevo lote" }).waitFor();
  });

  it("«Automático» sigue al idioma del sistema (simulado): en-GB → inglés, fr-FR → español, es-AR → español", async () => {
    await resetApp({ language: "system" });
    await page.addInitScript(INIT);
    const cases = [
      [["en-GB", "fr"], "New batch", "en"],
      [["fr-FR"], "Nuevo lote", "es"],
      [["fr-FR", "en-US"], "New batch", "en"],
      [["es-AR"], "Nuevo lote", "es"],
    ];
    for (const [langs, heading, lang] of cases) await checkSystem(langs, heading, lang);
    await systemLanguages(null);
  });

  it("en ventanas estrechas el inglés no desborda la página ni corta textos sin elipsis", async () => {
    const files = copies([0, 1, 2]);
    const { locked, broken } = variants();
    await resetApp({ language: "en" });
    await drop([...files, locked, broken]);
    for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    const problems = [];
    for (const [w, h] of [[1280, 800], [900, 640], [720, 600]]) {
      await viewport(w, h);
      for (const key of ["Control+1", "Control+2", "Control+3", "Control+4", "Control+5"]) {
        await page.keyboard.press(key);
        await page.waitForTimeout(250);
        for (const p of await clipped()) problems.push(`${w}x${h} ${key}: ${p}`);
      }
    }
    await restoreViewport();
    assert.deepEqual(problems, []);
  });
});
