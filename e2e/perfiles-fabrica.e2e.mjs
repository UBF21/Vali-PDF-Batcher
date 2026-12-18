// Perfiles de fábrica: desde el primer arranque el combo «Perfil» ofrece «Predeterminado» y al menos 3 perfiles más, listos para usar,
// sin escribir nada en profiles.json. Elegir uno aplica sus reglas; «Predeterminado» sigue siendo el seleccionado al empezar. es y en.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, choose, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";

useApp();

const profileCombo = (name) => page.getByRole("combobox", { name });
const optionNames = async () => (await page.getByRole("option").allInnerTexts()).map((t) => t.trim());
const storedProfiles = () => {
  const file = path.join(APPDATA, "profiles.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
};

describe("perfiles de fábrica (es)", () => {
  it("el combo ofrece al menos 3 opciones más, con «Predeterminado» seleccionado", async () => {
    await resetApp();
    const combo = profileCombo("Perfil");
    assert.equal((await combo.innerText()).trim(), "Predeterminado");
    await combo.click();
    const names = await optionNames();
    assert.ok(names.length >= 4, `opciones: ${names.join(" | ")}`);
    assert.deepEqual(names, ["Predeterminado", "Lotes de 25 páginas", "Para correo (20 MB)", "Archivo verificado"]);
    await shot("330-combo-perfiles-de-fabrica");
    await page.keyboard.press("Escape");
    // No se escribió ningún perfil en disco: los de fábrica no se guardan.
    const saved = storedProfiles();
    assert.ok(!saved || (saved.profiles ?? []).length === 0, "profiles.json sin perfiles de fábrica");
  });

  it("elegir uno aplica sus reglas y volver a «Predeterminado» restablece las de fábrica", async () => {
    await resetApp();
    const pages = page.getByLabel("Máx. páginas por lote");
    const weight = page.getByLabel("Máx. peso por lote (MB)");
    assert.equal(await pages.inputValue(), "50");
    await choose("Perfil", "Lotes de 25 páginas");
    await waitFor(async () => (await pages.inputValue()) === "25", "25 páginas");
    assert.equal((await profileCombo("Perfil").innerText()).trim(), "Lotes de 25 páginas");
    await choose("Perfil", "Para correo (20 MB)");
    await waitFor(async () => (await weight.inputValue()) === "20" && (await pages.inputValue()) === "", "20 MB sin tope de páginas");
    await shot("331-perfil-para-correo-aplicado");
    await choose("Perfil", "Predeterminado");
    await waitFor(async () => (await pages.inputValue()) === "50" && (await weight.inputValue()) === "", "reglas de fábrica");
    assert.equal((await profileCombo("Perfil").innerText()).trim(), "Predeterminado");
  });

  it("la pantalla de Perfiles los lista con su resumen; son de solo lectura y se pueden duplicar", async () => {
    await resetApp();
    await page.keyboard.press("Control+3");
    await page.getByRole("heading", { level: 1, name: "Perfiles" }).waitFor();
    const list = page.getByRole("list", { name: "Perfiles" });
    for (const n of ["Predeterminado", "Lotes de 25 páginas", "Para correo (20 MB)", "Archivo verificado"]) await list.getByText(n, { exact: true }).waitFor();
    await list.getByText("Archivo verificado", { exact: true }).click();
    const rules = page.getByRole("list", { name: "Reglas del perfil" });
    await rules.getByText("Verificación", { exact: false }).first().waitFor();
    for (const n of ["Renombrar", "Eliminar", "Actualizar con las reglas actuales"]) assert.equal(await page.getByRole("button", { name: n }).count(), 0, n);
    await shot("332-perfiles-de-fabrica-en-la-pantalla");
    await page.getByRole("button", { name: "Duplicar" }).click();
    await list.getByText("Archivo verificado (copia)", { exact: true }).waitFor();
    await waitFor(() => storedProfiles()?.profiles?.length === 1, "solo la copia en disco");
    assert.equal(storedProfiles().profiles[0].name, "Archivo verificado (copia)");
  });
});

describe("perfiles de fábrica (en)", () => {
  it("el combo «Profile» ofrece los nombres en inglés y «Default» seleccionado", async () => {
    await resetApp({ language: "en" });
    const combo = profileCombo("Profile");
    assert.equal((await combo.innerText()).trim(), "Default");
    await combo.click();
    assert.deepEqual(await optionNames(), ["Default", "25-page batches", "For email (20 MB)", "Verified archive"]);
    await shot("333-combo-perfiles-de-fabrica-en");
    await page.keyboard.press("Escape");
    await choose("Profile", "25-page batches");
    await waitFor(async () => (await page.getByLabel("Max. pages per batch").inputValue()) === "25", "25 pages");
  });
});
