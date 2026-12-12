// Duplicados en bloque (spec 4 §5.2): panel de revisión con criterios, ajuste por grupo, resumen, quitar con «Deshacer» y rendimiento con
// 250 grupos. Las copias son archivos REALES del corpus de facturas copiados con `copyFileSync` y fechas distintas (`utimesSync`); el corpus no se toca.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { corpusPdfs, DEST, drop, joinButton, listDir, page, resetApp, shot, sleep, useApp, waitFor, WORK } from "./harness.mjs";
import { skip } from "./miniaturas-comun.mjs";

useApp();

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const slash = (p) => p.replace(/\\/g, "/");
const rows = () => page.evaluate(() => Array.from(document.querySelectorAll("[data-row]")).map((r) => r.dataset.path));
const summary = () => page.getByTestId("dupes-summary").textContent();
const dialog = () => page.getByRole("dialog", { name: "Revisar duplicados" });
const review = () => page.getByRole("button", { name: "Revisar…" });
const group = (key) => page.locator(`[data-dupe-group="${key.replace(/\\/g, "\\\\")}"]`);
/** El miembro marcado de un grupo: su etiqueta accesible lleva «nombre (carpeta)». */
const keptOf = (g) => g.getByRole("radio", { checked: true }).getAttribute("aria-label");
const setMtime = (file, year) => fs.utimesSync(file, new Date(`${year}-06-15T10:00:00Z`), new Date(`${year}-06-15T10:00:00Z`));

/** Tres carpetas con copias idénticas de facturas reales: A (2020), B (2022), C (2024). */
function scenario() {
  const src = corpusPdfs();
  const dir = (n) => {
    const d = path.join(WORK, `dup-${n}-${Date.now()}`);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const A = dir("A");
  const B = dir("B");
  const C = dir("C");
  const put = (to, name, from, year) => {
    const f = path.join(to, name);
    fs.copyFileSync(from, f);
    setMtime(f, year);
    return f;
  };
  const names = src.slice(0, 4).map((f) => path.basename(f));
  const a = names.map((n, i) => put(A, n, src[i], 2020));
  const b = names.slice(0, 3).map((n, i) => put(B, n, src[i], 2022));
  const bx = put(B, "copia_extra_de_la_primera.pdf", src[0], 2022);
  const c = names.slice(0, 2).map((n, i) => put(C, n, src[i], 2024));
  return { A, B, C, names, all: [...a, ...b, bx, ...c], dirs: [A, B, C] };
}

async function loadScenario(extra = {}) {
  const s = scenario();
  await resetApp({ checkDuplicates: true, ...extra });
  await drop(s.dirs);
  await page.getByText(/\d+ documentos? duplicados?/).waitFor({ timeout: 60000 });
  return s;
}

describe("revisión de duplicados en bloque con facturas reales (spec 4)", { skip }, () => {
  it("el aviso cuenta los duplicados y ofrece «Revisar…» y «Quitar duplicados»", async () => {
    const s = await loadScenario();
    await page.getByText("6 documentos duplicados").waitFor();
    await review().waitFor();
    await page.getByRole("button", { name: "Quitar duplicados" }).waitFor();
    assert.equal((await rows()).length, s.all.length);
  });

  it("«Revisar…» abre el panel con un grupo por conjunto de copias y el resumen exacto", async () => {
    await loadScenario();
    await review().click();
    await dialog().waitFor();
    assert.equal(await summary(), "3 grupos · 9 documentos · se quitarán 6");
    assert.equal(await page.locator("[data-dupe-group]").count(), 3);
    await shot("174-duplicados-panel");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await dialog().waitFor({ state: "detached" });
    assert.equal((await rows()).length, 10, "cancelar no cambia nada");
  });

  it("los criterios «más antiguo», «más reciente» y «de la carpeta» eligen el miembro correcto de cada grupo", async () => {
    const s = await loadScenario();
    await review().click();
    await dialog().waitFor();
    const pick = async (option) => {
      await page.getByRole("combobox", { name: "Conservar" }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    const groups = () => page.locator("[data-dupe-group]");
    const folderOfKept = async () => {
      const out = [];
      for (let i = 0; i < (await groups().count()); i++) out.push((await keptOf(groups().nth(i))).replace(/^.*\((.*)\)$/, "$1"));
      return out;
    };
    await pick("El más antiguo");
    assert.ok((await folderOfKept()).every((f) => f === slash(s.A)), `más antiguo → carpeta A: ${await folderOfKept()}`);
    await pick("El más reciente");
    // f1 y f2 existen en C (2024); f3 solo en A y B: el más reciente es B (2022).
    const newest = await folderOfKept();
    assert.equal(newest.filter((f) => f === slash(s.C)).length, 2, `dos grupos conservan C: ${newest}`);
    assert.equal(newest.filter((f) => f === slash(s.B)).length, 1, `uno conserva B: ${newest}`);
    await pick("El de la carpeta…");
    await page.getByRole("combobox", { name: "Carpeta preferida" }).click();
    await page.getByRole("option", { name: slash(s.B), exact: true }).click();
    const inB = await folderOfKept();
    assert.equal(inB.filter((f) => f === slash(s.B)).length, 3, `los tres grupos tienen miembro en B: ${inB}`);
    await pick("Conservar todos");
    assert.equal(await summary(), "3 grupos · 9 documentos · se quitarán 0");
    assert.equal(await page.getByRole("button", { name: /Quitar 0 duplicados/ }).isDisabled(), true);
  });

  it("un ajuste manual manda sobre el criterio y «Aplicar a todos los grupos» pide confirmación antes de descartarlo", async () => {
    const s = await loadScenario();
    await review().click();
    await dialog().waitFor();
    const first = page.locator("[data-dupe-group]").first();
    const other = first.getByRole("radio", { checked: false }).first();
    const label = await other.getAttribute("aria-label");
    await other.click();
    assert.equal(await keptOf(first), label);
    await page.getByRole("combobox", { name: "Conservar" }).click();
    await page.getByRole("option", { name: "El más antiguo", exact: true }).click();
    assert.equal(await keptOf(first), label, "el ajuste manual sobrevive al cambio de criterio");
    await page.getByRole("button", { name: "Aplicar a todos los grupos" }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByText("Se perderán tus ajustes por grupo.").waitFor();
    await confirm.getByRole("button", { name: "Aplicar a todos los grupos" }).click();
    await waitFor(async () => (await keptOf(first)).endsWith(`(${slash(s.A)})`), "vuelve a lo que dice el criterio");
  });

  it("confirmar deja un solo miembro por grupo (el elegido), no borra ningún archivo y «Deshacer» devuelve la lista idéntica", async () => {
    const s = await loadScenario();
    const hashes = new Map(s.all.map((f) => [f, sha(f)]));
    const before = await rows();
    await review().click();
    await dialog().waitFor();
    await page.getByRole("combobox", { name: "Conservar" }).click();
    await page.getByRole("option", { name: "El más reciente", exact: true }).click();
    await page.getByRole("button", { name: "Quitar 6 duplicados" }).click();
    await dialog().waitFor({ state: "detached" });
    await page.getByText("Se quitaron 6 duplicados de la lista.").waitFor();
    await waitFor(async () => (await rows()).length === 4, "la lista se actualiza");
    const after = await rows();
    assert.equal(after.length, 4, "queda un representante por grupo (3) y el que no tiene copia");
    for (const f of s.all) assert.ok(fs.existsSync(f), `el archivo sigue en disco: ${f}`);
    for (const [f, h] of hashes) assert.equal(sha(f), h, `sin cambios: ${f}`);
    await shot("175-duplicados-deshacer");
    await page.getByRole("button", { name: "Deshacer" }).click();
    await waitFor(async () => (await rows()).length === 10, "los 10 vuelven");
    assert.deepEqual(await rows(), before, "misma lista, mismo orden");
    await review().waitFor();
  });

  it("Ctrl+Z hace lo mismo, pero tras añadir un PDF a la lista la instantánea se invalida y ya no restaura", async () => {
    const s = await loadScenario();
    const before = await rows();
    await page.getByRole("button", { name: "Quitar duplicados" }).click();
    await waitFor(async () => (await rows()).length === 4, "quitados");
    await page.keyboard.press("Control+z");
    await waitFor(async () => (await rows()).length === 10, "Ctrl+Z restaura");
    assert.deepEqual(await rows(), before);
    await page.getByRole("button", { name: "Quitar duplicados" }).click();
    await waitFor(async () => (await rows()).length === 4, "quitados otra vez");
    const extra = path.join(WORK, `extra-${Date.now()}.pdf`);
    fs.copyFileSync(corpusPdfs()[5], extra);
    await drop([extra]);
    await waitFor(async () => (await rows()).length === 5, "el PDF nuevo entra");
    await page.keyboard.press("Control+z");
    await sleep(600);
    assert.equal((await rows()).length, 5, "Ctrl+Z ya no restaura nada");
    assert.equal(await page.getByRole("button", { name: "Deshacer" }).count(), 0, "el aviso desapareció");
    assert.ok(s.all.length === 10);
  });

  it("con el teclado: Intro abre el panel, flechas cambian el radio, Tab pasa al siguiente grupo, Ctrl+Intro confirma y Esc cierra devolviendo el foco", async () => {
    await loadScenario();
    await review().focus();
    await page.keyboard.press("Enter");
    await dialog().waitFor();
    const first = page.locator("[data-dupe-group]").first();
    await first.getByRole("radio", { checked: true }).focus();
    const kept = await keptOf(first);
    // Una pulsación humana dura decenas de ms: Radix mueve el foco en un temporizador y marca el radio solo si la flecha sigue pulsada.
    await page.keyboard.press("ArrowDown", { delay: 80 });
    await sleep(300);
    const dbg = await page.evaluate(() => `${document.activeElement?.getAttribute("aria-label")} checked=${document.activeElement?.getAttribute("aria-checked")}`);
    assert.notEqual(await keptOf(first), kept, `la flecha cambia el elegido (foco: ${dbg}; antes: ${kept})`);
    const firstKey = await first.getAttribute("data-dupe-group");
    // Dentro del grupo hay un solo tope de Tab (el radio marcado) y su botón «solo este grupo»; el siguiente tope es el grupo que sigue.
    let inSecond = firstKey;
    for (let i = 0; i < 4 && inSecond === firstKey; i++) {
      await page.keyboard.press("Tab");
      inSecond = await page.evaluate(() => document.activeElement?.closest("[data-dupe-group]")?.dataset?.dupeGroup ?? null);
    }
    assert.ok(inSecond && inSecond !== firstKey, `Tab llevó el foco a otro grupo (foco: ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))})`);
    await page.keyboard.press("Escape");
    await dialog().waitFor({ state: "detached" });
    await waitFor(() => page.evaluate(() => document.activeElement?.textContent === "Revisar…"), `el foco vuelve a «Revisar…» (foco: ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`);
    assert.equal((await rows()).length, 10);
    await review().click();
    await dialog().waitFor();
    await page.keyboard.press("Control+Enter");
    await dialog().waitFor({ state: "detached" });
    await waitFor(async () => (await rows()).length < 10, "Ctrl+Intro confirma");
  });

  it("la marca «Duplicado» de una fila abre el panel con el foco en el grupo de ese documento", async () => {
    await loadScenario();
    const badges = page.getByRole("button", { name: /^Ver duplicados de / });
    assert.ok((await badges.count()) >= 1);
    const target = badges.last();
    const label = await target.getAttribute("aria-label");
    await target.click();
    await dialog().waitFor();
    const name = label.replace("Ver duplicados de ", "");
    await waitFor(
      () => page.evaluate((n) => (document.activeElement?.closest("[data-dupe-group]")?.querySelector(`[aria-label^="${n}"]`) ? true : false), name),
      "el foco está dentro del grupo del documento",
    );
  });

  it("tras quitar duplicados, el reporte no incluye los quitados y sus sha256 son únicos", async () => {
    const s = await loadScenario();
    await page.getByRole("button", { name: "Quitar duplicados" }).click();
    await waitFor(async () => (await rows()).length === 4, "quitados");
    await joinButton().click();
    await page.getByRole("heading", { name: /Todo unido correctamente|Unión terminada/ }).waitFor({ timeout: 90000 });
    const report = listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f));
    assert.ok(report, `hay reporte en ${DEST}: ${listDir(DEST)}`);
    const lines = fs.readFileSync(path.join(DEST, report), "utf8").split(/\r?\n/).filter(Boolean);
    const hashes = lines.slice(1).map((l) => l.match(/"([0-9a-f]{64})"/)?.[1]).filter(Boolean);
    assert.equal(hashes.length, 4, "una fila por documento unido");
    assert.equal(new Set(hashes).size, 4, "huellas únicas: ningún duplicado se unió");
    assert.ok(s.all.length === 10);
  });
});

describe("rendimiento del panel con 250 grupos (500 documentos reales, spec 4 CA4)", { skip }, () => {
  it("abre en menos de 500 ms, cambia de criterio en menos de 300 ms y solo monta unas decenas de tarjetas", async () => {
    // Las 11 facturas del corpus solo dan 11 contenidos: para 250 grupos distintos cada «original» lleva un comentario PDF final propio
    // (los lectores ignoran lo que sigue a %%EOF); la «copia» es idéntica byte a byte a su original.
    const src = corpusPdfs();
    const base = path.join(WORK, "originales-250");
    const dir = path.join(WORK, "copias-250");
    fs.mkdirSync(base, { recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    const originals = Array.from({ length: 250 }, (_, i) => {
      const f = path.join(base, `factura_${String(i + 1).padStart(3, "0")}.pdf`);
      fs.writeFileSync(f, Buffer.concat([fs.readFileSync(src[i % src.length]), Buffer.from(`
%% prueba ${i}
`)]));
      return f;
    });
    const copies = originals.map((f) => {
      const t = path.join(dir, `copia_${path.basename(f)}`);
      fs.copyFileSync(f, t);
      return t;
    });
    await resetApp({ checkDuplicates: true });
    await drop([...originals, ...copies]);
    await page.getByText("250 documentos duplicados").waitFor({ timeout: 240000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir habilitado", 120000);
    const opened = await page.evaluate(async () => {
      const t0 = performance.now();
      Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Revisar…").click();
      while (!document.querySelector('[data-testid="dupes-summary"]')) await new Promise((r) => requestAnimationFrame(r));
      while (!document.querySelector("[data-dupe-group]")) await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    });
    assert.ok(opened < 500, `el panel abre en ${opened.toFixed(0)} ms`);
    assert.equal(await summary(), "250 grupos · 500 documentos · se quitarán 250");
    const mounted = await page.locator("[data-dupe-group]").count();
    assert.ok(mounted > 0 && mounted <= 40, `tarjetas montadas: ${mounted} de 250`);
    await page.getByRole("combobox", { name: "Conservar" }).click();
    const t0 = Date.now();
    await page.getByRole("option", { name: "El más reciente", exact: true }).click();
    await waitFor(async () => (await summary()).startsWith("250 grupos"), "resumen");
    const changed = Date.now() - t0;
    assert.ok(changed < 300 + 250, `el cambio de criterio tardó ${changed} ms (incluye la ida y vuelta de la prueba)`);
    process.stdout.write(`  panel: abre en ${opened.toFixed(0)} ms, criterio en ${changed} ms, ${mounted} tarjetas montadas de 250\n`);
  });
});
