import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { page, resetApp, shot, useApp } from "./harness.mjs";

useApp();

const dialog = () => page.getByRole("dialog");

describe("bienvenida de la primera vez", () => {
  it("aparece sola, recorre los tres pasos y «Empezar sin ejemplo» la cierra para siempre", async () => {
    await resetApp({ onboarded: false });
    await dialog().waitFor();
    await dialog().getByText("Une muchos PDFs en lotes, sin esfuerzo").waitFor();
    await shot("20-bienvenida-paso-1");
    await dialog().getByRole("button", { name: "Siguiente" }).click();
    await dialog().getByText("Así de simple").waitFor();
    await shot("21-bienvenida-paso-2");
    await dialog().getByRole("button", { name: "Siguiente" }).click();
    await dialog().getByText("Todo listo para empezar").waitFor();
    await shot("22-bienvenida-paso-3");
    await dialog().getByRole("button", { name: "Empezar sin ejemplo" }).click();
    await dialog().waitFor({ state: "detached" });
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
    assert.equal(await dialog().count(), 0, "no vuelve a aparecer tras recargar");
  });

  it("«Probar con un ejemplo» carga los PDFs de práctica: 3 normales, 1 cifrado y 1 dañado", async () => {
    await resetApp({ onboarded: false, destination: "" });
    await dialog().waitFor();
    await dialog().getByRole("button", { name: "Siguiente" }).click();
    await dialog().getByRole("button", { name: "Siguiente" }).click();
    await dialog().getByRole("button", { name: "Probar con un ejemplo" }).click();
    await dialog().waitFor({ state: "detached" });
    for (const name of ["01_contrato_ACME.pdf", "02_informe_ventas.pdf", "03_pedido_GLOBEX_cifrado.pdf", "04_factura_diciembre.pdf", "05_informe_danado.pdf"]) {
      await page.getByText(name).first().waitFor();
    }
    await shot("23-ejemplo-cargado");
  });
});
