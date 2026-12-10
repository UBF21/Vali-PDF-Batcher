import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinButton, menuButton, page, resetApp, shot, useApp, waitFor } from "./harness.mjs";

useApp();

describe("arranque y vista inicial", () => {
  it("arranca con el menú plegado, la zona de arrastre y «Unir» ausente o deshabilitado", async () => {
    await resetApp();
    const sidebar = page.locator("[data-slot=sidebar]").first();
    assert.equal(await sidebar.getAttribute("data-state"), "collapsed");
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    const join = joinButton();
    assert.ok((await join.count()) === 0 || (await join.first().isDisabled()));
    await shot("01-arranque-vacio");
  });

  it("el menú se despliega y se pliega con el botón del encabezado", async () => {
    await resetApp();
    const sidebar = page.locator("[data-slot=sidebar]").first();
    const toggle = page.getByRole("button", { name: "Plegar o expandir el menú" });
    await toggle.click();
    await waitFor(async () => (await sidebar.getAttribute("data-state")) === "expanded", "menú expandido");
    await menuButton("Lotes").waitFor();
    await shot("02-menu-expandido");
    await toggle.click();
    await waitFor(async () => (await sidebar.getAttribute("data-state")) === "collapsed", "menú plegado");
  });

  it("Ctrl+2 abre la ayuda y Ctrl+1 vuelve a los lotes", async () => {
    await resetApp();
    await page.keyboard.press("Control+2");
    await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
    await page.keyboard.press("Control+1");
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
  });
});
