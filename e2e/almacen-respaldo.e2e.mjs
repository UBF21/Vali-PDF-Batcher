// Un almacén ilegible no se pierde: antes del primer guardado se hace una copia `<almacén>.json.bak-<AAAAMMDDhhmmss>` con el contenido
// original y solo entonces se escribe el archivo nuevo. Ventana real; el archivo dañado se siembra en la carpeta de datos de la app.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, page, resetApp, useApp, waitFor } from "./harness.mjs";

useApp();

const storeFile = (name) => path.join(APPDATA, `${name}.json`);
const backups = (name) => fs.readdirSync(APPDATA).filter((f) => f.startsWith(`${name}.json.bak-`) && /-\d{14}/.test(f));

/** El profiles.json actual si ya es JSON legible (mientras sea el archivo dañado, null). */
function readProfiles() {
  try {
    return JSON.parse(fs.readFileSync(storeFile("profiles"), "utf8"));
  } catch {
    return null;
  }
}

describe("copia de seguridad de un almacén ilegible", () => {
  it("profiles.json ilegible: se crea la copia con el contenido original antes de guardar el perfil nuevo", async () => {
    await resetApp();
    const garbage = '{"schemaVersion":1,"profiles":[{"id":"p1","name":"Valioso"';
    fs.writeFileSync(storeFile("profiles"), garbage);
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    await page.keyboard.press("Control+3");
    await page.getByRole("heading", { level: 1, name: "Perfiles" }).waitFor();
    await page.getByRole("status").filter({ hasText: /dañado|ilegible/i }).first().waitFor();
    assert.deepEqual(backups("profiles"), [], "mientras no se guarda nada, no hace falta copia");
    assert.equal(fs.readFileSync(storeFile("profiles"), "utf8"), garbage, "leer no modifica el archivo");

    await page.getByRole("textbox", { name: "Nombre del perfil nuevo" }).fill("Perfil tras el daño");
    await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
    await page.getByRole("list", { name: "Perfiles" }).getByText("Perfil tras el daño", { exact: true }).waitFor();

    const [bak] = await waitFor(() => (backups("profiles").length ? backups("profiles") : null), "la copia profiles.json.bak-*");
    assert.equal(fs.readFileSync(path.join(APPDATA, bak), "utf8"), garbage, "la copia conserva el contenido original, sin tocar");
    const saved = await waitFor(() => readProfiles(), "profiles.json nuevo y legible");
    assert.deepEqual(saved.profiles.map((p) => p.name), ["Perfil tras el daño"]);

    await page.getByRole("textbox", { name: "Nombre del perfil nuevo" }).fill("Segundo perfil");
    await page.getByRole("button", { name: "Crear desde las reglas actuales" }).click();
    await page.getByRole("list", { name: "Perfiles" }).getByText("Segundo perfil", { exact: true }).waitFor();
    await waitFor(() => readProfiles()?.profiles.length === 2, "el segundo guardado");
    assert.equal(backups("profiles").length, 1, "la copia se hace una sola vez, no en cada guardado");
  });
});
