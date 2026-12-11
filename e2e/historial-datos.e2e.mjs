// Lote D, parte 3: límite, borrado, búsqueda, abrir ubicación y datos dañados del historial (spec §5.17), con el almacén sembrado.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { choose, interceptCommands, page, shot, sleep, useApp, DEST, waitFor, drop } from "./harness.mjs";
import { detail, go, items, limitSelect, readStore, savedHistory, seed, shown, seedEntry, storeFile } from "./historial-helpers.mjs";
import { copies, corpus, load, runAndWait } from "./lote-b.mjs";
import { resetApp, writeStore } from "./harness.mjs";

useApp();

const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

describe("límite, recorte, borrado y búsqueda del historial (spec §5.17)", { skip }, () => {
  it("con 200 entradas, una unión nueva recorta la más antigua y conserva 200", async () => {
    await seed(Array.from({ length: 200 }, (_, i) => seedEntry(i)));
    await go(4, "Historial");
    await shown(200);
    assert.equal((await limitSelect().textContent()).trim(), "200");
    await shot("135-historial-200-entradas");
    await go(1, "Nuevo lote");
    const [file] = copies([0]);
    await drop([file]);
    await page.getByText(path.basename(file), { exact: true }).first().waitFor();
    await runAndWait();
    await waitFor(() => !readStore("history").entries[0].id.startsWith("seed-"), "la entrada nueva guardada");
    const saved = readStore("history");
    assert.equal(saved.entries.length, 200, "entradas tras recortar");
    assert.equal(saved.limit, 200);
    const ids = saved.entries.map((e) => e.id);
    assert.ok(!ids.includes("seed-199"), "la más antigua se recortó");
    assert.equal(ids[1], "seed-0", "la más reciente sembrada quedó segunda");
    assert.ok(!ids[0].startsWith("seed-"), "la nueva va primero");
    assert.equal(saved.entries[0].outcome, "ok");
  });

  it("bajar el límite recorta las más antiguas, con confirmación", async () => {
    await seed(Array.from({ length: 120 }, (_, i) => seedEntry(i)));
    await go(4, "Historial");
    await choose("Ejecuciones que se conservan", "100");
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /20 ejecuciones más antiguas/);
    await shot("136-historial-confirmar-limite");
    await dialog.getByRole("button", { name: "Conservar todas" }).click();
    await shown(120);
    await choose("Ejecuciones que se conservan", "100");
    await page.getByRole("alertdialog").getByRole("button", { name: "Recortar" }).click();
    await waitFor(() => readStore("history").limit === 100, "límite 100 guardado");
    const saved = await savedHistory(100);
    assert.equal(saved.entries[0].id, "seed-0");
    assert.equal(saved.entries.at(-1).id, "seed-99");
    await shown(100);
  });

  it("borrar una entrada y vaciar todo piden confirmación y no tocan los archivos", async () => {
    const keep = path.join(DEST, "Sembrado_0.pdf");
    await seed([seedEntry(0), seedEntry(1), seedEntry(2)]);
    fs.mkdirSync(DEST, { recursive: true });
    fs.writeFileSync(keep, "contenido que el historial no debe tocar");
    await go(4, "Historial");
    await detail().waitFor();
    await page.getByRole("button", { name: "Borrar esta ejecución" }).click();
    await shot("137-historial-confirmar-borrar");
    await page.getByRole("alertdialog").getByRole("button", { name: "Conservar" }).click();
    await shown(3);
    await page.getByRole("button", { name: "Borrar esta ejecución" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Borrar", exact: true }).click();
    const afterOne = await savedHistory(2);
    assert.deepEqual(afterOne.entries.map((e) => e.id), ["seed-1", "seed-2"]);
    await shown(2);

    await page.getByRole("button", { name: "Vaciar historial" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Conservar" }).click();
    await shown(2);
    await page.getByRole("button", { name: "Vaciar historial" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Vaciar", exact: true }).click();
    await savedHistory(0);
    await page.getByText("Todavía no hay uniones registradas").waitFor();
    await shot("138-historial-vacio");
    assert.equal(fs.readFileSync(keep, "utf8"), "contenido que el historial no debe tocar", "vaciar el historial no borra archivos");
  });

  it("buscar y filtrar por resultado", async () => {
    await seed([
      seedEntry(0, { profile: { id: "a", name: "Facturas", modified: false } }),
      seedEntry(1, { outcome: "cancelled", profile: { id: "b", name: "Mensual", modified: true } }),
      seedEntry(2, { outcome: "failed", note: "Se perdió el disco." }),
    ]);
    await go(4, "Historial");
    await shown(3);
    await page.getByRole("searchbox", { name: "Buscar en el historial" }).fill("mensual");
    await shown(1);
    assert.match(await items().first().innerText(), /Cancelada/);
    await page.getByRole("searchbox", { name: "Buscar en el historial" }).fill("");
    await choose("Resultado", "Fallida");
    await shown(1);
    await page.getByText("Se perdió el disco.").waitFor();
    await page.getByRole("searchbox", { name: "Buscar en el historial" }).fill("zzzz");
    await page.getByText("Ninguna ejecución coincide").waitFor();
    await shot("139-historial-sin-coincidencias");
  });
});

describe("abrir ubicación, carpeta y reporte desde el historial", { skip }, () => {
  it("usa reveal_path y open_path con las rutas reales (sin abrir el Explorador) y avisa si el archivo ya no está", async () => {
    await load(copies([0, 1, 2]));
    await runAndWait();
    await go(4, "Historial");
    await detail().waitFor();
    const e = (await savedHistory(1)).entries[0];
    const lot = e.lots[0];
    const report = e.reports.find((r) => r.kind === "report");
    const spy = await interceptCommands(["reveal_path", "open_path"]);
    await page.getByRole("button", { name: `Abrir ubicación de ${path.basename(lot.file)}` }).click();
    await page.getByRole("button", { name: "Abrir carpeta de destino" }).click();
    await page.getByRole("button", { name: "Ver reporte" }).click();
    await waitFor(async () => (await spy.calls()).length >= 3, "las tres llamadas");
    const calls = await spy.calls();
    await spy.stop();
    const norm = (p) => path.normalize(p).toLowerCase();
    assert.equal(calls[0].cmd, "reveal_path");
    assert.equal(norm(calls[0].args.path), norm(lot.file));
    assert.equal(calls[1].cmd, "open_path");
    assert.equal(norm(calls[1].args.path), norm(DEST));
    assert.equal(calls[2].cmd, "reveal_path");
    assert.equal(norm(calls[2].args.path), norm(report.path));
    assert.equal(await page.getByRole("alert").count(), 0);
    await shot("140-historial-detalle-lotes");

    // Sin la intercepción, el comando real rechaza un archivo que ya no existe y la pantalla lo dice.
    fs.rmSync(lot.file);
    await page.getByRole("button", { name: `Abrir ubicación de ${path.basename(lot.file)}` }).click();
    await page.getByRole("alert").filter({ hasText: "No se pudo abrir la ubicación" }).waitFor();
    await shot("141-historial-ubicacion-no-disponible");
  });
});

describe("datos dañados del historial", { skip }, () => {
  it("entradas rotas se descartan con aviso y las buenas se conservan; una versión futura no se pisa", async () => {
    await resetApp();
    writeStore("history", { schemaVersion: 1, limit: -5, entries: [seedEntry(0), null, { id: "x" }, { ...seedEntry(1), outcome: "rarisimo" }, seedEntry(2)] });
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(4, "Historial");
    await page.getByRole("status").filter({ hasText: "descartaron entradas dañadas" }).waitFor();
    await shown(2);
    assert.equal((await limitSelect().textContent()).trim(), "200", "un límite inválido vuelve al 200");

    const future = JSON.stringify({ schemaVersion: 9, limit: 50, entries: [seedEntry(0)], extra: true });
    fs.writeFileSync(storeFile("history"), future);
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(4, "Historial");
    await page.getByRole("status").filter({ hasText: "versión más nueva" }).waitFor();
    await shown(1);
    await page.getByRole("button", { name: "Borrar esta ejecución" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Borrar", exact: true }).click();
    await sleep(600);
    assert.equal(fs.readFileSync(storeFile("history"), "utf8"), future, "el archivo de la versión futura quedó intacto");
    await shot("142-historial-version-futura");
  });
});
