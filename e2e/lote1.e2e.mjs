// Lote 1 del cierre total, en la ventana real: archivos en uso (P5), enlaces (P9), rutas largas (P8), espacio en disco (P7),
// fases con progreso por documento (P6) y pausa por tramos (P3). PDFs sintéticos (makeInput): no necesita el corpus.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, pagesOf, resetApp, shot, sleep, useApp, waitFor, WORK } from "./harness.mjs";

const heading = (name) => page.getByRole("heading", { name });
/** Archivos `.part` (y intermedios `.part.tN`) que queden bajo `dir`, en cualquier subcarpeta. */
function partsUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const here = entries.filter((e) => !e.isDirectory() && e.name.includes(".part")).map((e) => e.name);
  return entries.filter((e) => e.isDirectory()).reduce((all, e) => all.concat(partsUnder(path.join(dir, e.name))), here);
}
const leftovers = () => partsUnder(DEST);
const sealed = (dir = DEST) => listDir(dir).filter((f) => f.endsWith(".pdf"));

async function load(files, settings = {}) {
  await resetApp(settings);
  await drop(files);
  for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor({ timeout: 30000 });
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado", 30000);
}

/** Otro programa con el archivo abierto SIN compartirlo (un PowerShell propio que lo retiene hasta `release`). */
async function holdOpen(file) {
  const ps = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", `$f=[System.IO.File]::Open('${file.replaceAll("'", "''")}','Open','Read','None'); 'locked'; Start-Sleep -Seconds 600`], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("PowerShell no abrió el archivo")), 30000);
    ps.stdout.on("data", (d) => String(d).includes("locked") && (clearTimeout(timer), resolve()));
    ps.on("error", reject);
  });
  return { release: () => ps.kill() };
}

describe("archivos en uso por otro programa (P5)", () => {
  useApp();

  it("al analizar, un documento abierto en otro programa queda «En uso», se avisa, y «Reintentar lectura» lo recupera al cerrarlo", async () => {
    const [a, b] = makeInput([{ name: "libre.pdf", pages: 2 }, { name: "ocupado.pdf", pages: 3 }]);
    await resetApp();
    const note = page.getByTestId("inuse-notice");
    const lock = await holdOpen(b);
    try {
      await drop([a, b]);
      await note.waitFor({ timeout: 60000 });
      assert.match((await note.textContent()) ?? "", /1 documento lo tiene abierto otro programa/);
      await page.getByText(/En uso · no se unirá/).waitFor();
      await shot("180-archivo-en-uso");
    } finally {
      lock.release();
    }
    await sleep(500);
    await page.getByRole("button", { name: "Reintentar lectura" }).click();
    await note.waitFor({ state: "hidden", timeout: 30000 });
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir con los dos documentos", 30000);
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 60000 });
    assert.equal(pagesOf(path.join(DEST, sealed()[0])), 5);
    assert.deepEqual(leftovers(), []);
  });

  it("si un original se abre en otro programa DESPUÉS de analizar, el lote falla con esa causa, no deja .part y «Reintentar lotes fallidos» lo une al cerrarlo", async () => {
    const [a, b] = makeInput([{ name: "uno.pdf", pages: 2 }, { name: "dos.pdf", pages: 4 }]);
    await load([a, b]);
    const lock = await holdOpen(b);
    try {
      await joinButton().click();
      await heading("La unión no se pudo completar").waitFor({ timeout: 90000 });
      await page.getByText(/en uso por otro programa/).first().waitFor();
      assert.deepEqual(sealed(), [], "no se selló nada");
      assert.deepEqual(leftovers(), [], "ningún .part queda");
    } finally {
      lock.release();
    }
    await sleep(500);
    await page.getByRole("button", { name: "Reintentar lotes fallidos" }).click();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir tras reintentar", 30000);
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 60000 });
    assert.equal(pagesOf(path.join(DEST, sealed()[0])), 6);
    assert.deepEqual(leftovers(), []);
  });
});

describe("enlaces y junctions (P9)", () => {
  useApp();
  const junction = (link, target) => {
    try {
      execFileSync("cmd", ["/c", "mklink", "/J", link, target], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };

  it("un destino que es una junction local se acepta y el archivo se escribe en la carpeta real", async (t) => {
    const real = path.join(WORK, "destino-real");
    const link = path.join(WORK, "atajo-destino");
    fs.mkdirSync(real, { recursive: true });
    if (!junction(link, real)) return t.skip("no se pudo crear la junction");
    const files = makeInput([{ name: "a.pdf", pages: 1 }, { name: "b.pdf", pages: 2 }]);
    await load(files, { destination: link });
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 60000 });
    assert.equal(sealed(real).length, 1, "el lote está en la carpeta real");
    assert.equal(pagesOf(path.join(real, sealed(real)[0])), 3);
  });

  it("una carpeta con una junction dentro: el enlace no se recorre y se avisa", async (t) => {
    const root = path.join(WORK, "con-enlace");
    const other = path.join(WORK, "otra-carpeta");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    const [inside] = makeInput([{ name: "dentro.pdf", pages: 1 }]);
    fs.copyFileSync(inside, path.join(root, "dentro.pdf"));
    const [outside] = makeInput([{ name: "fuera.pdf", pages: 1 }]);
    fs.copyFileSync(outside, path.join(other, "fuera.pdf"));
    if (!junction(path.join(root, "atajo"), other)) return t.skip("no se pudo crear la junction");
    await resetApp();
    await drop([root]);
    await page.getByText("dentro.pdf", { exact: true }).first().waitFor({ timeout: 30000 });
    await page.getByText(/Se omitió 1 enlace simbólico dentro de las carpetas/).first().waitFor({ timeout: 15000 });
    assert.equal(await page.getByText("fuera.pdf", { exact: true }).count(), 0, "lo que cuelga del enlace no entra");
  });
});

describe("rutas largas (P8)", () => {
  useApp();

  it("un nombre de lote que no cabe en la ruta se acorta con ~hash, se avisa y el archivo existe", async () => {
    const files = makeInput([{ name: "a.pdf", pages: 1 }, { name: "b.pdf", pages: 1 }]);
    const dest = path.join(DEST, "c".repeat(120));
    await load(files, { destination: dest, template: `${"L".repeat(110)}_{n}`, maxPages: 1 });
    await joinButton().click();
    await heading(/Unión terminada con avisos|Todo unido correctamente/).waitFor({ timeout: 60000 });
    const names = sealed(dest);
    assert.equal(names.length, 2);
    assert.ok(names.every((n) => /~[0-9a-f]{8}\.pdf$/.test(n)), names.join(", "));
    assert.equal(new Set(names).size, 2, "los dos lotes no colisionan");
    assert.ok(names.every((n) => path.join(dest, n).length <= 240));
    await page.getByText(/se acortó a|acortó/).first().waitFor({ timeout: 15000 });
    await shot("181-nombre-acortado");
  });

  it("una carpeta de destino tan larga que no cabe ningún nombre: el lote falla antes de escribir nada, con una explicación", async () => {
    const files = makeInput([{ name: "a.pdf", pages: 1 }]);
    const dest = path.join(DEST, "d".repeat(235 - DEST.length));
    await load(files, { destination: dest });
    await joinButton().click();
    await heading("La unión no se pudo completar").waitFor({ timeout: 60000 });
    await page.getByText(/demasiado larga para guardar archivos en Windows/).first().waitFor();
    assert.equal(fs.existsSync(dest), false, "no se creó nada");
  });
});

describe("espacio en disco: avisa antes de unir (P7)", () => {
  // Volumen imaginario de 16 MB (solo en la compilación de depuración): la unión pide más de 64 MB de margen (aviso previo) y cada
  // lote exige 16 MB más su propio peso, así que ni el primero cabe y el motor se detiene sin escribir nada.
  useApp({ env: { VALI_E2E_FREE_BYTES: String(16 * 1024 * 1024) } });
  const dialog = () => page.getByTestId("space-dialog");

  it("muestra cuánto hace falta, Cancelar no escribe nada y «Unir de todos modos» se detiene limpiamente en el primer lote que no cabe", async () => {
    const files = makeInput([{ name: "a.pdf", pages: 1 }, { name: "b.pdf", pages: 1 }]);
    await load(files, { maxPages: 1 });
    await joinButton().click();
    await dialog().waitFor({ timeout: 30000 });
    const text = (await dialog().textContent()) ?? "";
    assert.match(text, /No hay espacio suficiente en el disco/);
    assert.match(text, /necesita unos/);
    await shot("182-espacio-insuficiente");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await dialog().waitFor({ state: "hidden" });
    assert.equal(fs.existsSync(DEST), false, "cancelar no crea nada");
    await joinButton().click();
    await dialog().waitFor();
    await page.getByRole("button", { name: "Unir de todos modos" }).click();
    await heading("La unión no se pudo completar").waitFor({ timeout: 60000 });
    await page.getByText(/No hay espacio suficiente en el disco/).first().waitFor();
    assert.deepEqual(sealed(), []);
    assert.deepEqual(leftovers(), []);
  });
});

describe("espacio en disco crítico (P7)", () => {
  useApp({ env: { VALI_E2E_FREE_BYTES: String(1024 * 1024) } });

  it("con menos del 5 % de lo necesario no se ofrece «Unir de todos modos»", async () => {
    const files = makeInput([{ name: "a.pdf", pages: 1 }]);
    await load(files);
    await joinButton().click();
    const dialog = page.getByTestId("space-dialog");
    await dialog.waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole("button", { name: "Unir de todos modos" }).count(), 0);
    assert.match((await dialog.textContent()) ?? "", /no se puede continuar/);
  });
});

describe("fases, progreso por documento y pausa por tramos (P6, P3)", () => {
  // Tramos de 150 páginas por omisión; aquí 100 para que un lote de 6 documentos de 90 páginas se una en varios tramos.
  useApp({ env: { VALI_E2E_STEP_PAGES: "100" } });

  it("un lote grande se une por tramos con el resultado completo, y la pausa pedida se confirma («En pausa») y se reanuda sin dejar intermedios", async () => {
    const files = makeInput(Array.from({ length: 6 }, (_, i) => ({ name: `doc-${i + 1}.pdf`, pages: 90 })));
    await load(files, { maxPages: 5000 });
    await joinButton().click();
    await page.getByRole("button", { name: "Pausar" }).click();
    await page.getByText(/En pausa/).first().waitFor({ timeout: 30000 });
    await shot("183-pausa-por-tramos");
    const frozen = sealed().length;
    await sleep(1500);
    assert.equal(sealed().length, frozen, "en pausa no se sella nada");
    await page.getByRole("button", { name: "Reanudar" }).click();
    await heading("Todo unido correctamente").waitFor({ timeout: 120000 });
    assert.equal(sealed().length, 1);
    assert.equal(pagesOf(path.join(DEST, sealed()[0])), 540, "el resultado por tramos tiene todas las páginas");
    assert.deepEqual(leftovers(), [], "ni .part ni intermedios .part.tN");
  });

  it("la línea de estado nombra el documento en curso de cada lote mientras se une", async () => {
    const files = makeInput(Array.from({ length: 12 }, (_, i) => ({ name: `fac-${String(i + 1).padStart(2, "0")}.pdf`, pages: 2 })));
    await load(files, { maxPages: 2 });
    await page.evaluate(() => {
      window.__lines = new Set();
      new MutationObserver(() => {
        const t = document.getElementById("run-lot-line")?.textContent;
        if (t) window.__lines.add(t);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 90000 });
    const lines = await page.evaluate(() => [...window.__lines]);
    // Verificar y Agrupar duran milisegundos con tan pocos documentos: su texto por documento y por lote lo cubren Vitest (stageLine)
    // y Rust (eventos analyze y group con doc y lotName); aqui solo lo que dura lo bastante para verse.
    assert.ok(lines.some((l) => /Lote \d+ de 12 · fac-\d+\.pdf \(1 de 1\)/.test(l)), `Unir nombra el documento: ${lines.join(" | ")}`);
  });
});
