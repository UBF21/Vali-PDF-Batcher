// Lote A, parte 1 (spec §6.2, §7): zona de pendientes arriba, resultado honesto con pendientes fuera y
// «Reintentar pendientes». Todo con facturas reales del corpus (copiadas: los originales no se tocan) y variantes
// reales: una protegida con clave (qpdf) y una descarga cortada.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { corpusPdfs, DEST, drop, joinButton, listDir, page, pagesOf, qpdf, resetApp, shot, stubDialogs, TEST_PASSWORD, useApp, waitFor, WORK } from "./harness.mjs";

useApp();

const corpus = corpusPdfs();
const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

const LOCKED = "factura_protegida.pdf";
const BROKEN = "factura_cortada.pdf";
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const field = (name) => page.getByRole("textbox", { name: `Contraseña de ${name}` });
const heading = (name) => page.getByRole("heading", { name });

let seq = 0;
/** Dos facturas reales sueltas + una protegida con clave + una cortada, en una carpeta propia. Devuelve rutas y hashes de los originales. */
function stage() {
  const dir = path.join(WORK, `pendientes-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const copy = (i, name) => {
    const target = path.join(dir, name);
    fs.copyFileSync(corpus[i], target);
    return target;
  };
  const good = [copy(0, "b1_factura.pdf"), copy(1, "b2_factura.pdf")];
  const plain = copy(2, "tmp_para_cifrar.pdf");
  const locked = path.join(dir, LOCKED);
  qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
  const lockedPages = pagesOf(plain);
  fs.rmSync(plain);
  const broken = copy(3, BROKEN);
  fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 15000));
  const all = [...good, locked, broken];
  return { good, locked, broken, lockedPages, all, hashes: new Map(all.map((f) => [f, sha(f)])) };
}

/** Posición vertical (px) de la primera fila de la lista cuyo texto empieza por `text`. */
const rowTop = (text) =>
  page.evaluate((t) => {
    const li = Array.from(document.querySelectorAll("ul[aria-label='Documentos por lote'] > li")).find((x) => (x.textContent ?? "").startsWith(t));
    return li ? li.getBoundingClientRect().top : null;
  }, text);

async function load(s) {
  await resetApp();
  await drop(s.all);
  await field(LOCKED).waitFor();
  await page.getByText(BROKEN).waitFor();
  await page.getByText(/Lote 1 ·/).waitFor();
}

describe("zona de pendientes (spec §6.2)", { skip }, () => {
  it("los pendientes van en un grupo superior, antes del primer lote, con su candado y la contraseña por fila", async () => {
    const s = stage();
    await load(s);
    const header = await rowTop("Pendientes");
    const locked = await rowTop(LOCKED);
    const broken = await rowTop(BROKEN);
    const lot = await rowTop("Lote 1");
    const firstGood = await rowTop("b1_factura.pdf");
    assert.ok(header !== null && locked !== null && broken !== null && lot !== null && firstGood !== null, "todas las filas existen");
    assert.ok(header < locked && locked < lot, `cabecera ${header} < protegido ${locked} < lote ${lot}`);
    assert.ok(broken < lot, "el dañado también va arriba del primer lote");
    assert.ok(firstGood > lot, "los documentos del lote van debajo de su corte");
    await page.getByText(/Pendientes · 2/).waitFor();
    // Contraseña por fila y común siguen ahí.
    assert.equal(await field(LOCKED).count(), 1);
    await page.getByRole("textbox", { name: /Contraseña común/ }).waitFor();
    // Candado ámbar solo en el protegido; el dañado va en tinta neutra.
    const icons = await page.evaluate(
      ([a, b]) => {
        const cls = (name) => {
          const li = Array.from(document.querySelectorAll("ul[aria-label='Documentos por lote'] > li")).find((x) => (x.textContent ?? "").startsWith(name));
          return li.querySelector("svg.lucide-lock, svg.lucide-file-x")?.getAttribute("class") ?? "";
        };
        return { locked: cls(a), broken: cls(b) };
      },
      [LOCKED, BROKEN],
    );
    assert.match(icons.locked, /text-warn/);
    assert.doesNotMatch(icons.broken, /text-warn/);
    await shot("70-pendientes-arriba");
  });
});

describe("resultado honesto con pendientes fuera (spec §6.2, §7)", { skip }, () => {
  it("unir dejando fuera un protegido y un cortado: «avisos», cuáles y por qué, reporte con ellos y originales intactos", async () => {
    const s = stage();
    await load(s);
    await joinButton().click();
    await heading("Unión terminada con avisos").waitFor({ timeout: 60000 });
    assert.equal(await heading("Todo unido correctamente").count(), 0, "no se presenta como éxito limpio");
    const list = page.getByRole("list", { name: "Pendientes que quedaron fuera" });
    const items = await list.locator("li").allInnerTexts();
    assert.equal(items.length, 2);
    assert.match(items.join("|"), new RegExp(`${LOCKED}\\s+Protegido`));
    assert.match(items.join("|"), new RegExp(`${BROKEN}\\s+Dañado`));
    await page.getByText(/2 pendientes quedaron fuera/).waitFor();
    await shot("71-resultado-con-avisos");

    // El lote se creó con las dos facturas buenas, sin cifrar y válido.
    const files = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(files.length, 1, `un lote: ${files}`);
    const out = path.join(DEST, files[0]);
    assert.equal(pagesOf(out), s.good.reduce((n, f) => n + pagesOf(f), 0));
    assert.match(qpdf("--show-encryption", out), /not encrypted/i);
    assert.doesNotThrow(() => qpdf("--check", out));

    // El reporte (diálogo de guardar simulado) incluye los pendientes y ninguna contraseña.
    const csvPath = path.join(WORK, `reporte-${seq}.csv`);
    await stubDialogs({ save: csvPath });
    await page.getByRole("button", { name: "Reporte" }).click();
    await waitFor(() => fs.existsSync(csvPath) && fs.statSync(csvPath).size > 0, "el CSV del reporte, ya escrito");
    const csv = fs.readFileSync(csvPath, "utf8");
    assert.ok(csv.includes(LOCKED) && csv.includes(BROKEN), "los dos pendientes están en el reporte");
    assert.match(csv, /Pendiente/);
    assert.match(csv, /Protegido: no se unió/);
    assert.match(csv, /Dañado: no se unió/);
    assert.ok(!csv.includes(TEST_PASSWORD), "el reporte no lleva contraseñas");

    for (const [f, h] of s.hashes) assert.equal(sha(f), h, `original intacto: ${path.basename(f)}`);
  });

  it("«Reintentar pendientes» vuelve con solo esos documentos; se desbloquea con la clave y sale un lote nuevo", async () => {
    const s = stage();
    await load(s);
    await joinButton().click();
    await heading("Unión terminada con avisos").waitFor({ timeout: 60000 });
    const first = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(first.length, 1);

    await page.getByRole("button", { name: "Reintentar pendientes" }).click();
    // Vista de revisión con SOLO los dos pendientes: las facturas ya unidas no están.
    await field(LOCKED).waitFor();
    await page.getByText(BROKEN).waitFor();
    assert.equal(await page.getByText("b1_factura.pdf").count(), 0);
    assert.equal(await page.getByText("b2_factura.pdf").count(), 0);
    assert.equal(await heading("Unión terminada con avisos").count(), 0);
    await page.getByText(/Pendientes · 2/).waitFor();
    await shot("72-reintentar-pendientes");

    // Clave incorrecta primero, luego la correcta.
    await field(LOCKED).fill("equivocada");
    await field(LOCKED).press("Enter");
    await page.getByRole("alert").filter({ hasText: "Contraseña incorrecta" }).waitFor();
    await field(LOCKED).fill(TEST_PASSWORD);
    await field(LOCKED).press("Enter");
    await waitFor(async () => (await field(LOCKED).count()) === 0, "el protegido se desbloquea");
    await page.getByText("Los lotes se guardarán sin contraseña.").waitFor();
    await shot("73-pendiente-desbloqueado");

    await joinButton().click();
    // El dañado sigue sin poder unirse: el segundo resultado también es «avisos», con solo ese pendiente.
    await heading("Unión terminada con avisos").waitFor({ timeout: 60000 });
    const left = await page.getByRole("list", { name: "Pendientes que quedaron fuera" }).locator("li").allInnerTexts();
    assert.equal(left.length, 1);
    assert.match(left[0], new RegExp(BROKEN));
    assert.equal(await page.getByText(LOCKED).count(), 0, "el desbloqueado ya no figura como pendiente");

    const files = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(files.length, 2, `el lote anterior se conserva y hay uno nuevo: ${files}`);
    assert.deepEqual(files.filter((f) => first.includes(f)), first, "el primer lote no se tocó");
    const second = path.join(DEST, files.find((f) => !first.includes(f)));
    assert.equal(pagesOf(second), s.lockedPages, "el lote nuevo tiene las páginas de la factura que estaba protegida");
    assert.match(qpdf("--show-encryption", second), /not encrypted/i, "la salida va sin clave");
    assert.doesNotThrow(() => qpdf("--check", second));
    assert.deepEqual(listDir(DEST).filter((f) => f.endsWith(".part")), []);
    for (const [f, h] of s.hashes) assert.equal(sha(f), h, `original intacto: ${path.basename(f)}`);
    await shot("74-segundo-resultado");
  });

  it("quitar el dañado al reintentar deja un resultado limpio: «Todo unido correctamente»", async () => {
    const s = stage();
    await load(s);
    await joinButton().click();
    await heading("Unión terminada con avisos").waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: "Reintentar pendientes" }).click();
    await field(LOCKED).waitFor();
    await page.getByRole("button", { name: `Quitar ${BROKEN}` }).click();
    await page.getByText(BROKEN).waitFor({ state: "detached" });
    await field(LOCKED).fill(TEST_PASSWORD);
    await field(LOCKED).press("Enter");
    await waitFor(async () => (await field(LOCKED).count()) === 0, "desbloqueo");
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 60000 });
    assert.equal(await page.getByRole("button", { name: "Reintentar pendientes" }).count(), 0);
    assert.equal(await page.getByRole("list", { name: "Pendientes que quedaron fuera" }).count(), 0);
    await shot("75-todo-unido-tras-reintento");
  });

  it("sin pendientes el resultado sigue siendo «Todo unido correctamente»", async () => {
    const s = stage();
    await resetApp();
    await drop(s.good);
    await page.getByText("b2_factura.pdf").waitFor();
    await joinButton().click();
    await heading("Todo unido correctamente").waitFor({ timeout: 60000 });
    assert.equal(await page.getByRole("button", { name: "Reintentar pendientes" }).count(), 0);
    assert.equal(await heading("Unión terminada con avisos").count(), 0);
  });
});
