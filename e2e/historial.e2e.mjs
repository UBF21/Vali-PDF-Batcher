// Lote D, parte 2 (spec §5.17): historial de uniones de punta a punta en la ventana real, con facturas reales del corpus
// (copiadas: los originales no se tocan). El historial vive en history.json, dentro de APPDATA.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { interceptCommands, joinButton, listDir, page, pagesOf, shot, sleep, TEST_PASSWORD, useApp, waitFor, DEST, APPDATA } from "./harness.mjs";
import { appdataFiles, detail, go, items, readStore, savedHistory, storeFile } from "./historial-helpers.mjs";
import { copies, corpus, load, runAndWait, variants } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

describe("una unión real queda en el historial (spec §5.17)", { skip }, () => {
  it("registra fecha, perfil, destino, lotes, páginas, duración y archivos de salida que existen en disco", async () => {
    const files = copies([0, 1, 2]);
    await load(files);
    const before = Date.now();
    await runAndWait();
    await go(4, "Historial");
    await items().first().waitFor();
    assert.equal(await items().count(), 1);
    assert.match(await items().first().innerText(), /Correcta/);
    assert.match(await items().first().innerText(), /Predeterminado/);
    await shot("131-historial-union-real");

    const saved = await savedHistory(1);
    const e = saved.entries[0];
    assert.equal(saved.schemaVersion, 1);
    assert.equal(saved.limit, 200);
    assert.equal(e.outcome, "ok");
    assert.equal(e.destination, DEST);
    assert.equal(e.profile.name, "Predeterminado");
    assert.ok(e.startedAt <= Date.now() && e.startedAt >= before - 120000, "la fecha de inicio es de esta ejecución");
    assert.ok(e.durationMs > 0, `duración real (${e.durationMs} ms)`);
    // Lotes reales: el archivo existe, sus páginas y su peso coinciden con el disco.
    assert.ok(e.lots.length >= 1);
    assert.equal(e.totals.lots, e.lots.length);
    assert.equal(e.totals.docs, 3);
    assert.equal(e.totals.pages, files.map((f) => pagesOf(f)).reduce((a, b) => a + b, 0) + 0, "páginas = las de las 3 facturas (sin hoja índice)");
    for (const lot of e.lots) {
      assert.ok(fs.existsSync(lot.file), `existe ${lot.file}`);
      assert.equal(path.dirname(lot.file).toLowerCase(), DEST.toLowerCase());
      assert.equal(pagesOf(lot.file), lot.pages);
      assert.equal(fs.statSync(lot.file).size, lot.bytes);
      assert.equal(lot.status, "sealed");
    }
    // El reporte automático también quedó registrado y existe.
    const report = e.reports.find((r) => r.kind === "report");
    assert.ok(report && fs.existsSync(report.path), "el reporte registrado existe");
    // Nada de los documentos de origen: ni rutas ni nombres.
    const text = JSON.stringify(e);
    for (const f of files) {
      assert.ok(!text.includes(path.basename(f)), `no guarda el nombre ${path.basename(f)}`);
      assert.ok(!text.includes(path.dirname(f)), "no guarda la carpeta de origen");
    }
    // La pantalla muestra lo mismo.
    const d = await detail().innerText();
    assert.ok(d.includes(DEST));
    for (const lot of e.lots) assert.ok(d.includes(path.basename(lot.file)));
    assert.ok(d.includes("Sellado"));
  });

  it("persiste tras recargar la app", async () => {
    const files = copies([0, 1]);
    await load(files);
    await runAndWait();
    await savedHistory(1);
    await sleep(300);
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(4, "Historial");
    await items().first().waitFor();
    assert.match(await items().first().innerText(), /Correcta/);
  });

  it("con avisos: un protegido sin clave queda como pendiente con su causa, sin contraseñas", async () => {
    const { locked } = variants();
    await load([...copies([0, 1]), locked]);
    await runAndWait();
    await page.getByRole("heading", { name: "Unión terminada con avisos" }).waitFor();
    await go(4, "Historial");
    await items().first().waitFor();
    assert.match(await items().first().innerText(), /Con avisos/);
    const pending = page.getByRole("list", { name: "Pendientes" });
    assert.match(await pending.innerText(), /factura_protegida\.pdf\s+Protegido/);
    await shot("132-historial-con-avisos");
    const e = (await savedHistory(1)).entries[0];
    assert.equal(e.outcome, "warnings");
    assert.deepEqual(e.pending, [{ name: "factura_protegida.pdf", status: "needsPassword" }]);
    assert.ok(!JSON.stringify(e).includes(locked), "el pendiente no guarda su ruta");
  });

  it("cancelada: se registra con los lotes que sí se sellaron", async () => {
    const files = copies(corpus.slice(0, 13).map((_, i) => i));
    await load(files);
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await page.getByText(new RegExp(`Lote ${files.length} ·`)).waitFor();
    await joinButton().click();
    await waitFor(() => listDir(DEST).filter((f) => f.endsWith(".pdf")).length >= 1, "el primer lote sellado", 60000);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("heading", { name: "Unión cancelada" }).waitFor({ timeout: 60000 });
    await go(4, "Historial");
    await items().first().waitFor();
    assert.match(await items().first().innerText(), /Cancelada/);
    const e = (await savedHistory(1)).entries[0];
    assert.equal(e.outcome, "cancelled");
    assert.ok(e.totals.sealed >= 1 && e.totals.sealed < files.length, `lotes sellados antes de cancelar: ${e.totals.sealed}`);
    for (const lot of e.lots.filter((l) => l.status === "sealed")) assert.ok(fs.existsSync(lot.file), `existe ${path.basename(lot.file)}`);
    await shot("133-historial-cancelada");
  });

  it("una unión que falla (destino imposible) se registra como fallida o no se registra si ni siquiera empezó", async () => {
    const files = copies([0]);
    // Un archivo donde debería haber una carpeta de destino: crear la carpeta es imposible.
    const bogus = path.join(path.dirname(files[0]), "no-soy-carpeta.txt");
    fs.writeFileSync(bogus, "x");
    await load(files, { destination: path.join(bogus, "salida") });
    await joinButton().click();
    await waitFor(
      async () => (await page.getByRole("button", { name: "Nuevo lote" }).count()) > 0 || (await page.getByRole("alert").count()) > 0 || (await page.getByText(/No se pudo|no se pudo/).count()) > 0,
      "un resultado de la unión fallida",
      60000,
    );
    await sleep(800);
    await shot("134-union-fallida");
    const finished = (await page.getByRole("button", { name: "Nuevo lote" }).count()) > 0;
    if (finished) {
      await go(4, "Historial");
      const e = (await savedHistory(1)).entries[0];
      assert.ok(["failed", "warnings"].includes(e.outcome), `resultado ${e.outcome}`);
      assert.equal(e.totals.sealed, 0);
    } else {
      // El motor rechazó la petición antes de empezar: no hubo ejecución que registrar.
      await go(4, "Historial");
      await page.getByText("Todavía no hay uniones registradas").waitFor();
    }
  });

  it("ningún archivo de APPDATA contiene la contraseña usada", async () => {
    const { locked } = variants();
    await load([...copies([0, 1]), locked]);
    const field = page.getByRole("textbox", { name: "Contraseña de factura_protegida.pdf" });
    await field.fill(TEST_PASSWORD);
    await field.press("Enter");
    await page.getByText(/Lote 1 ·/).waitFor();
    await waitFor(async () => (await page.getByRole("textbox", { name: "Contraseña de factura_protegida.pdf" }).count()) === 0, "el protegido ya desbloqueado");
    await runAndWait();
    await go(4, "Historial");
    await items().first().waitFor();
    assert.match(await items().first().innerText(), /Correcta/);
    await savedHistory(1);
    // Se crea también un perfil en la misma sesión: tampoco guarda la clave.
    await go(3, "Perfiles");
    await page.getByRole("textbox", { name: "Nombre del perfil nuevo" }).fill("Con clave");
    await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
    await waitFor(() => fs.existsSync(storeFile("profiles")) && readStore("profiles").profiles?.length === 1, "profiles.json");
    await sleep(500);
    const all = appdataFiles();
    assert.ok(all.some((f) => f.endsWith("history.json")) && all.some((f) => f.endsWith("profiles.json")) && all.some((f) => f.endsWith("settings.json")));
    for (const f of all) assert.ok(!fs.readFileSync(f).includes(TEST_PASSWORD), `${path.relative(APPDATA, f)} contiene la contraseña`);
  });
});

