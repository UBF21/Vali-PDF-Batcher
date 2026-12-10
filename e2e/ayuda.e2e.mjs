import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { page, resetApp, shot, useApp } from "./harness.mjs";

useApp();

describe("sección de ayuda", () => {
  it("lista los temas y abre uno con sus pasos", async () => {
    await resetApp();
    await page.keyboard.press("Control+2");
    await page.getByRole("heading", { name: /ayuda/i }).first().waitFor();
    await shot("10-ayuda-indice");
    const topic = page.getByRole("button", { name: /Primeros pasos/ }).first();
    await topic.click();
    await page.getByText(/Elige/).first().waitFor();
    await shot("11-ayuda-tema");
  });

  it("«Ver la bienvenida» reabre el modal y «Saltar» lo cierra sin perder la vista", async () => {
    await resetApp();
    await page.keyboard.press("Control+2");
    await page.getByRole("button", { name: /Ver la bienvenida/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Saltar" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await page.getByRole("heading", { name: /ayuda/i }).first().isVisible());
  });
});
