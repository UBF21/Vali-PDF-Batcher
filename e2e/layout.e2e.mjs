import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { copyReal, corpusPdfs, drop, page, resetApp, shot, useApp } from "./harness.mjs";

useApp();

/** Caja del contenedor del diseño y del área de contenido (existen en todas las fases) y, si hay panel de Reglas, su ancho. */
const widths = () =>
  page.evaluate(() => {
    const layout = document.querySelector("[data-testid=batch-layout]").getBoundingClientRect();
    const inset = document.querySelector("[data-slot=sidebar-inset]").getBoundingClientRect();
    const rules = document.querySelector("aside[aria-label=Reglas]")?.getBoundingClientRect();
    const sc = document.scrollingElement;
    return {
      layout: [Math.round(layout.left), Math.round(layout.width)],
      inset: [Math.round(inset.left), Math.round(inset.width)],
      rules: rules ? Math.round(rules.width) : null,
      scrolls: sc.scrollHeight > sc.clientHeight,
    };
  });

const skip = corpusPdfs().length < 2 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;

describe("ancho estable entre las fases de la pantalla principal", { skip }, () => {
  it("vacío, con archivos y con resultado ocupan el mismo ancho y el panel de reglas no se mueve", async () => {
    await resetApp();
    const empty = await widths();
    await shot("40-layout-vacio");

    const files = copyReal(2);
    await drop(files);
    await page.getByText(path.basename(files[1])).waitFor();
    await page.getByRole("button", { name: /^Unir/ }).waitFor();
    const loaded = await widths();
    await shot("41-layout-con-archivos");

    await page.getByRole("button", { name: /^Unir/ }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 60000 });
    const finished = await widths();
    await shot("42-layout-resultado");

    assert.deepEqual(loaded, empty, "con archivos: mismas medidas que vacío");
    assert.deepEqual({ ...finished, rules: null }, { ...empty, rules: null }, "con resultado: mismo contenedor y mismo ancho útil que vacío (el panel de Reglas no se muestra)");
    assert.equal(finished.scrolls, false, "el resultado no hace desplazar la página");
  });
});
