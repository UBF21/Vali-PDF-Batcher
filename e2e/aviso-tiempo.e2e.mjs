// Spec §13 «Documento enorme (> 500 págs o > 500 MB): permitido; advertencia de tiempo». Con el motor real: un plan pequeño no avisa;
// al sumar un PDF sintético de 600 páginas aparece, ANTES de pulsar Unir, el aviso de tiempo estimado (role=status, junto a los demás
// avisos del plan; la estimación la calcula el motor en `plan_lots`, `merge_time.rs`), y la unión sale entera. También en inglés.
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, pagesOf, resetApp, shot, useApp, waitFor } from "./harness.mjs";

useApp();

const notice = () => page.getByTestId("time-notice");
const mergeButton = () => page.getByRole("button", { name: /^Merge/ });

async function load(files, button = joinButton) {
  await drop(files);
  for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor({ timeout: 60000 });
  await waitFor(async () => (await button().isEnabled()) === true, "el botón Unir queda habilitado", 60000);
}

describe("aviso de tiempo previo a unir (documento enorme)", () => {
  it("no avisa en un plan pequeño; con un documento de 600 páginas avisa antes de unir y la unión sale entera", { timeout: 300000 }, async () => {
    await resetApp({ maxPages: 1000 });
    const small = makeInput([
      { name: "a_pequeno.pdf", pages: 5 },
      { name: "b_pequeno.pdf", pages: 3 },
    ]);
    await load(small);
    assert.equal(await notice().count(), 0, "un plan pequeño no muestra el aviso");

    const [huge] = makeInput([{ name: "c_enorme.pdf", pages: 600 }]);
    await load([huge]);
    await notice().waitFor({ timeout: 30000 });
    assert.equal(await notice().getAttribute("role"), "status");
    const text = (await notice().textContent()).trim();
    assert.match(text, /^1 documento enorme \(más de 500 páginas o 500 MB\): unir puede tardar unos \d{2}:\d{2} \(min:s, estimación\)\.$/);
    assert.equal(await page.getByTestId("plan-notes").getByTestId("time-notice").count(), 1, "va con los demás avisos del plan");
    assert.equal(await joinButton().isEnabled(), true, "el aviso no bloquea: Unir sigue disponible");
    await shot("310-aviso-tiempo-documento-enorme");

    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    const total = lots.map((l) => pagesOf(path.join(DEST, l))).reduce((x, y) => x + y, 0);
    assert.equal(total, 608, "se unen las 608 páginas");
  });

  it("en inglés", { timeout: 300000 }, async () => {
    await resetApp({ language: "en", maxPages: 1000 });
    const files = makeInput([
      { name: "huge.pdf", pages: 700 },
      { name: "also_huge.pdf", pages: 520 },
    ]);
    await load(files, mergeButton);
    await notice().waitFor({ timeout: 30000 });
    assert.match((await notice().textContent()).trim(), /^2 huge documents \(over 500 pages or 500 MB\): merging may take about \d{2}:\d{2} \(min:s, estimate\)\.$/);
    await shot("311-aviso-tiempo-en-ingles");
  });
});
