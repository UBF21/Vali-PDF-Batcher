import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drop, makeInput, page, resetApp, shot, useApp } from "./harness.mjs";

useApp();

/** Ancho en píxeles de la columna principal y del panel de reglas. */
const widths = () =>
  page.evaluate(() => {
    const grid = document.querySelector("[data-testid=batch-layout]");
    const main = grid.firstElementChild.getBoundingClientRect();
    const rules = document.querySelector("aside[aria-label=Reglas]").getBoundingClientRect();
    return { main: Math.round(main.width), rules: Math.round(rules.width), left: Math.round(main.left), rulesLeft: Math.round(rules.left) };
  });

describe("ancho estable entre las fases de la pantalla principal", () => {
  it("vacío, con archivos y con resultado ocupan el mismo ancho y el panel de reglas no se mueve", async () => {
    await resetApp();
    const empty = await widths();
    await shot("40-layout-vacio");

    await drop(makeInput([{ name: "a1.pdf", pages: 20 }, { name: "a2.pdf", pages: 18 }]));
    await page.getByText("a2.pdf").waitFor();
    await page.getByRole("button", { name: /^Unir/ }).waitFor();
    const loaded = await widths();
    await shot("41-layout-con-archivos");

    await page.getByRole("button", { name: /^Unir/ }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 60000 });
    const finished = await widths();
    await shot("42-layout-resultado");

    assert.deepEqual(loaded, empty, "con archivos: mismas medidas que vacío");
    assert.deepEqual(finished, empty, "con resultado: mismas medidas que vacío");
  });
});
