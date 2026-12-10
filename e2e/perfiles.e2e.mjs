// Lote D, parte 1 (spec §5.16, §7.5, §9): perfiles de reglas de punta a punta en la ventana real, con facturas reales
// del corpus (copiadas: los originales no se tocan). Los perfiles viven en profiles.json, dentro de APPDATA.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, joinButton, menuButton, page, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";
import { copies, corpus, load } from "./lote-b.mjs";

useApp();

const skip = corpus.length < 4 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

const storeFile = (name) => path.join(APPDATA, `${name}.json`);
const readStore = (name) => JSON.parse(fs.readFileSync(storeFile(name), "utf8"));
const heading = (name) => page.getByRole("heading", { level: 1, name });
const pagesField = () => page.getByLabel("Máx. páginas por lote");
const orderField = () => page.locator("label").filter({ hasText: /^Orden/ }).locator("select");
const nameField = () => page.getByRole("textbox", { name: "Nombre del perfil nuevo" });

/** Va a una sección con su atajo de teclado (Ctrl+1 a Ctrl+4). */
async function go(n, title) {
  await page.keyboard.press(`Control+${n}`);
  await heading(title).waitFor();
}

/** Cambia las reglas del panel a unas que no son las de fábrica. */
async function setCustomRules() {
  await pagesField().fill("7");
  await orderField().selectOption("size");
  await page.getByText("Añadir hoja índice al inicio de cada lote").click();
  await waitFor(async () => (await pagesField().inputValue()) === "7", "el límite de páginas escrito");
}

async function createProfile(name) {
  await go(3, "Perfiles");
  await nameField().fill(name);
  await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
  await page.getByRole("list", { name: "Perfiles" }).getByText(name, { exact: true }).waitFor();
}

describe("perfiles de reglas (spec §5.16)", { skip }, () => {
  it("la barra lateral y los atajos Ctrl+3 y Ctrl+4 llevan a Perfiles e Historial", async () => {
    await resetApp();
    await go(3, "Perfiles");
    await go(4, "Historial");
    await go(1, "Nuevo lote");
    await menuButton("Perfiles").click();
    await heading("Perfiles").waitFor();
    await menuButton("Historial").click();
    await heading("Historial").waitFor();
    await go(2, "Ayuda");
    await page.getByRole("textbox", { name: "Buscar en la ayuda" }).fill("Perfiles");
    await page.getByRole("button", { name: "Perfiles de reglas" }).click();
    await page.getByText("Crear desde las reglas actuales", { exact: false }).first().waitFor();
    await shot("120-ayuda-perfiles");
    await page.getByRole("textbox", { name: "Buscar en la ayuda" }).fill("Historial");
    await page.locator("button[aria-current]").filter({ hasText: /^Historial$/ }).click();
    await page.getByText("Vaciar historial", { exact: false }).first().waitFor();
    await shot("121-ayuda-historial");
  });

  it("crear un perfil desde reglas no por defecto, cambiar las reglas y aplicarlo: las reglas vuelven", async () => {
    await resetApp();
    await setCustomRules();
    await createProfile("Facturas del mes");
    const list = page.getByRole("list", { name: "Perfiles" });
    assert.match(await list.innerText(), /Predeterminado/);
    await page.getByRole("list", { name: "Reglas del perfil" }).getByText("Tamaño").waitFor();
    await shot("122-perfiles-con-un-perfil");

    // Se guardó en profiles.json, versionado, con las reglas y nada más.
    await waitFor(() => fs.existsSync(storeFile("profiles")) && readStore("profiles").profiles?.length === 1, "profiles.json con el perfil");
    const saved = readStore("profiles");
    assert.equal(saved.schemaVersion, 1);
    assert.equal(saved.profiles[0].name, "Facturas del mes");
    assert.deepEqual(
      { maxPages: saved.profiles[0].rules.maxPages, order: saved.profiles[0].rules.order, indexSheet: saved.profiles[0].rules.indexSheet },
      { maxPages: 7, order: "size", indexSheet: true },
    );
    assert.equal(saved.activeId, saved.profiles[0].id);
    for (const k of ["destination", "view", "onboarded"]) assert.ok(!(k in saved.profiles[0].rules), `el perfil no guarda ${k}`);

    // Cambia las reglas y vuelve a aplicar el perfil.
    await go(1, "Nuevo lote");
    await pagesField().fill("33");
    await orderField().selectOption("name");
    await page.getByRole("combobox", { name: "Perfil" }).locator("option:checked").filter({ hasText: "modificado" }).waitFor({ state: "attached" });
    await go(3, "Perfiles");
    await page.getByRole("list", { name: "Perfiles" }).getByText("Activo · modificado").waitFor();
    await page.getByRole("button", { name: /Facturas del mes/ }).click();
    await page.getByRole("button", { name: "Aplicar al lote" }).click();
    await heading("Nuevo lote").waitFor();
    await waitFor(async () => (await pagesField().inputValue()) === "7", "el límite vuelve a 7");
    assert.equal(await orderField().inputValue(), "size");
    assert.equal(await page.getByRole("combobox", { name: "Perfil" }).locator("option:checked").innerText(), "Facturas del mes");
    await shot("123-reglas-tras-aplicar-perfil");
    // El destino y la vista no cambiaron.
    assert.equal(readStore("settings").destination.length > 0, true);
  });

  it("con facturas reales cargadas, aplicar un perfil pide confirmación y recalcula los lotes; cancelar no cambia nada", async () => {
    const files = copies([0, 1, 2]);
    await load(files);
    await pagesField().fill("1000");
    await page.getByRole("button", { name: "Unir 1 lote" }).waitFor();
    await createProfile("Todo junto");
    await go(1, "Nuevo lote");
    await pagesField().fill("1");
    await page.getByRole("button", { name: "Unir 3 lotes" }).waitFor();
    await go(3, "Perfiles");
    await page.getByRole("button", { name: /Todo junto/ }).click();
    await page.getByRole("button", { name: "Aplicar al lote" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /3 documentos cargados/);
    await shot("124-confirmar-aplicar-perfil");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await go(1, "Nuevo lote");
    assert.equal(await pagesField().inputValue(), "1", "cancelar no cambia las reglas");
    await page.getByRole("button", { name: "Unir 3 lotes" }).waitFor();
    // Desde el selector del panel: confirma, aplica y recalcula con las mismas facturas cargadas.
    await page.getByRole("combobox", { name: "Perfil" }).selectOption({ label: "Predeterminado (modificado)" }).catch(() => undefined);
    await page.getByRole("combobox", { name: "Perfil" }).selectOption({ label: "Predeterminado" });
    await page.getByRole("alertdialog").getByRole("button", { name: "Aplicar perfil" }).click();
    await waitFor(async () => (await pagesField().inputValue()) === "50", "vuelve a 50 páginas");
    await page.getByRole("button", { name: /^Unir 1 lote$/ }).waitFor();
    await page.getByText(path.basename(files[2]), { exact: true }).first().waitFor();
  });

  it("renombrar, duplicar y eliminar, con la validación de nombres", async () => {
    await resetApp();
    await createProfile("Uno");
    const create = page.getByRole("button", { name: "Crear desde las reglas actuales" });
    // Nombre vacío, repetido (sin distinguir mayúsculas), de «Predeterminado» y demasiado largo.
    await nameField().fill("   ");
    await create.click();
    await page.getByRole("alert").filter({ hasText: "Escribe un nombre" }).waitFor();
    await nameField().fill("uno");
    await create.click();
    await page.getByRole("alert").filter({ hasText: "Ya existe" }).waitFor();
    await nameField().fill("PREDETERMINADO");
    await create.click();
    await page.getByRole("alert").filter({ hasText: "Ya existe" }).waitFor();
    await nameField().fill("x".repeat(61));
    await create.click();
    await page.getByRole("alert").filter({ hasText: "hasta 60 caracteres" }).waitFor();
    await shot("125-perfiles-validacion-de-nombre");
    assert.equal(readStore("profiles").profiles.length, 1, "ningún nombre inválido llegó al disco");
    await nameField().fill("");

    // Renombrar.
    await page.getByRole("button", { name: "Renombrar" }).click();
    const rename = page.getByRole("textbox", { name: "Nuevo nombre" });
    await rename.fill("Dos");
    await page.getByRole("button", { name: "Guardar nombre" }).click();
    await page.getByRole("heading", { level: 2, name: "Dos" }).waitFor();
    await waitFor(() => readStore("profiles").profiles[0].name === "Dos", "el nombre nuevo en el disco");

    // Duplicar.
    await page.getByRole("button", { name: "Duplicar" }).click();
    await page.getByRole("heading", { level: 2, name: "Dos (copia)" }).waitFor();
    await waitFor(() => readStore("profiles").profiles.length === 2, "la copia en el disco");
    assert.deepEqual(readStore("profiles").profiles[1].rules, readStore("profiles").profiles[0].rules);
    await shot("126-perfil-duplicado");

    // Eliminar: «Conservar» no borra; confirmar sí, y el activo vuelve a «Predeterminado».
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Conservar" }).click();
    assert.equal(readStore("profiles").profiles.length, 2);
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await shot("127-confirmar-eliminar-perfil");
    await page.getByRole("alertdialog").getByRole("button", { name: "Eliminar perfil" }).click();
    await waitFor(() => readStore("profiles").profiles.length === 1, "el perfil borrado del disco");
    assert.deepEqual(readStore("profiles").profiles.map((p) => p.name), ["Dos"]);
    assert.equal(readStore("profiles").activeId, "default", "borrar el perfil activo devuelve a Predeterminado");
    // «Predeterminado» no se puede borrar ni renombrar.
    await page.getByRole("list", { name: "Perfiles" }).getByText("Predeterminado").click();
    assert.equal(await page.getByRole("button", { name: "Eliminar", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Renombrar" }).count(), 0);
  });

  it("«Actualizar con las reglas actuales» reemplaza las reglas del perfil", async () => {
    await resetApp();
    await createProfile("Mutable");
    await go(1, "Nuevo lote");
    await pagesField().fill("12");
    await go(3, "Perfiles");
    await page.getByRole("button", { name: "Actualizar con las reglas actuales" }).click();
    await waitFor(() => readStore("profiles").profiles[0].rules.maxPages === 12, "las reglas nuevas en el disco");
    assert.equal(await page.getByRole("button", { name: "Actualizar con las reglas actuales" }).isDisabled(), true);
  });

  it("los perfiles persisten tras recargar la app y el selector del panel los ofrece", async () => {
    await resetApp();
    await setCustomRules();
    await createProfile("Persistente");
    await waitFor(() => fs.existsSync(storeFile("profiles")) && readStore("profiles").profiles?.length === 1, "profiles.json");
    await sleep(300);
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    // El perfil activo y las reglas siguen.
    const selected = page.getByRole("combobox", { name: "Perfil" }).locator("option:checked");
    assert.equal(await selected.innerText(), "Persistente");
    assert.equal(await pagesField().inputValue(), "7");
    await go(3, "Perfiles");
    await page.getByRole("list", { name: "Perfiles" }).getByText("Persistente").waitFor();
    await shot("128-perfil-tras-recargar");
  });

  it("datos dañados o de una versión futura no rompen la app y no se pisan", async () => {
    await resetApp();
    // JSON roto en ambos almacenes.
    fs.writeFileSync(storeFile("profiles"), "{ esto no es json");
    fs.writeFileSync(storeFile("history"), "\u0000\u0000basura");
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(3, "Perfiles");
    await page.getByRole("status").filter({ hasText: "dañado" }).waitFor();
    await shot("129-perfiles-archivo-danado");
    await go(4, "Historial");
    await page.getByRole("status").filter({ hasText: "dañado" }).waitFor();
    await page.getByText("Todavía no hay uniones registradas").waitFor();
    // La app sigue siendo usable: se puede crear un perfil y queda guardado bien formado.
    await createProfile("Tras el daño");
    await waitFor(() => {
      try {
        return readStore("profiles").profiles.length === 1;
      } catch {
        return false;
      }
    }, "profiles.json reescrito");

    // Entradas rotas dentro de un archivo válido: se descartan las malas y se avisa.
    const good = { id: "p1", name: "Buena", rules: { maxPages: 9 }, updatedAt: 1 };
    fs.writeFileSync(storeFile("profiles"), JSON.stringify({ schemaVersion: 1, activeId: "p1", profiles: [good, null, 7, { id: "x" }, { ...good, id: "p2" }] }));
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(3, "Perfiles");
    await page.getByRole("status").filter({ hasText: "descartaron perfiles dañados" }).waitFor();
    await page.getByRole("list", { name: "Perfiles" }).getByText("Buena").waitFor();

    // Versión futura: se lee, se avisa y NO se sobrescribe.
    const future = JSON.stringify({ schemaVersion: 99, activeId: "f1", profiles: [{ id: "f1", name: "Del futuro", rules: { maxPages: 3 }, updatedAt: 1, nuevo: true }] });
    fs.writeFileSync(storeFile("profiles"), future);
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await go(3, "Perfiles");
    await page.getByRole("status").filter({ hasText: "versión más nueva" }).waitFor();
    await page.getByRole("list", { name: "Perfiles" }).getByText("Del futuro").waitFor();
    await nameField().fill("No debe guardarse");
    await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
    await sleep(600);
    assert.equal(fs.readFileSync(storeFile("profiles"), "utf8"), future, "el archivo de la versión futura quedó intacto");
    await shot("130-perfiles-version-futura");
  });
});
