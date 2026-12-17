// Lote 3d: firma digital, formularios XFA y capas (spec §17 R2: «se avisa si se detectan»). PDFs sintéticos sembrados con `buildPdf`
// (`exotic`: firma sin criptografía real, `/AcroForm /XFA`, `/OCProperties` con una capa oculta; uno de ellos cifrado y desbloqueado en la
// interfaz). Se comprueban las insignias en la lista y en las miniaturas (icono + texto, tooltip accesible con el teclado), el aviso previo a
// unir, la nota del reporte que escribe el motor y la del que exporta la interfaz, y que la unión real descarta el XFA y las capas.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { DEST, drop, joinButton, listDir, makeInput, page, qpdf, resetApp, shot, stubDialogs, TEST_PASSWORD, waitFor, WORK } from "./harness.mjs";
import { parseCsv, runAndWait } from "./lote-b.mjs";
import { useApp } from "./harness.mjs";

useApp();

const LOCKED = "capas_protegido.pdf";
const NOTE = {
  "firmado.pdf": "firma digital invalidada al unir",
  "formulario_xfa.pdf": "formulario XFA descartado al unir",
  "planos_capas.pdf": "capas perdidas al unir (las ocultas pasan a verse)",
  [LOCKED]: "capas perdidas al unir (las ocultas pasan a verse)",
  "normal.pdf": "",
};

const stage = () =>
  makeInput([
    { name: "normal.pdf", pages: 2 },
    { name: "firmado.pdf", pages: 1, exotic: "signed" },
    { name: "formulario_xfa.pdf", pages: 1, exotic: "xfa" },
    { name: "planos_capas.pdf", pages: 1, exotic: "layers" },
    { name: LOCKED, pages: 1, exotic: "layers", encrypt: TEST_PASSWORD },
  ]);

/** Carga los PDFs y desbloquea el cifrado con su contraseña en la propia fila (o tarjeta). */
async function load(settings = {}) {
  await resetApp(settings);
  await drop(stage());
  await page.getByRole("textbox", { name: `Contraseña de ${LOCKED}` }).fill(TEST_PASSWORD);
  await page.getByRole("button", { name: `Probar ${LOCKED}` }).click();
  await waitFor(async () => (await page.getByRole("textbox", { name: `Contraseña de ${LOCKED}` }).count()) === 0, "el cifrado queda desbloqueado");
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
}

/** La fila (o tarjeta) de un documento por su nombre. */
const rowOf = (name) => page.locator("[data-row]").filter({ has: page.getByText(name, { exact: true }) });
const losses = async (name) => rowOf(name).locator("[data-loss]").evaluateAll((els) => els.map((e) => e.getAttribute("data-loss")));

async function expectBadges() {
  assert.deepEqual(await losses("firmado.pdf"), ["signed"]);
  assert.deepEqual(await losses("formulario_xfa.pdf"), ["xfa"]);
  assert.deepEqual(await losses("planos_capas.pdf"), ["layers"]);
  assert.deepEqual(await losses(LOCKED), ["layers"], "también en un PDF cifrado, una vez desbloqueado");
  assert.deepEqual(await losses("normal.pdf"), [], "un PDF normal no muestra nada");
}

describe("firma digital, XFA y capas (spec §17 R2)", () => {
  it("la lista marca cada caso con icono y texto, el tooltip se lee con el teclado y hay un aviso previo a unir", async () => {
    await load();
    await expectBadges();
    const signed = page.getByRole("img", { name: /^Firmado: Tiene una firma digital\. Al unir, la firma se copia pero deja de ser válida/ });
    assert.equal(await signed.count(), 1, "nombre accesible con la explicación");
    assert.equal(await page.locator("[data-loss][title]").count(), 0, "sin title= nativo");
    await signed.focus();
    await page.getByRole("tooltip").filter({ hasText: "el PDF unido ya no es el documento que se firmó" }).first().waitFor();
    const notice = page.getByTestId("loss-notice");
    assert.equal(
      (await notice.textContent()).trim(),
      "4 documentos tienen algo que la unión no conserva (1 firmado: la firma deja de ser válida, 1 formulario XFA: se descarta y 2 con capas: las ocultas pasan a verse). Si lo necesitas, conserva los originales.",
    );
    assert.equal(await notice.getAttribute("role"), "status");
    await shot("281-avisos-firma-xfa-capas");
  });

  it("las miniaturas llevan las mismas insignias", async () => {
    await load({ view: "thumbs" });
    await page.getByTestId("lot-grid").waitFor();
    await expectBadges();
    await page.getByTestId("loss-notice").waitFor();
    await shot("282-avisos-miniaturas");
  });

  it("al unir, el reporte del motor y el que exporta la interfaz dicen qué se perdió; la salida ya no tiene XFA ni capas", async () => {
    await load();
    await runAndWait();
    const csv = listDir(DEST).find((f) => /^Reporte_.*\.csv$/.test(f));
    assert.ok(csv, "el motor escribió el reporte");
    checkNotes(parseCsv(path.join(DEST, csv)));
    const exported = path.join(WORK, "reporte-avisos.csv");
    await stubDialogs({ save: exported });
    await page.getByRole("button", { name: "Reporte" }).click();
    await waitFor(() => fs.existsSync(exported) && fs.statSync(exported).size > 0, "el CSV exportado desde la interfaz");
    checkNotes(parseCsv(exported));
    for (const lot of listDir(DEST).filter((f) => f.endsWith(".pdf"))) {
      const objects = qpdf("--json=2", "--json-key=qpdf", path.join(DEST, lot));
      assert.ok(!objects.includes("/XFA") && !objects.includes("/OCProperties"), `${lot}: la unión descarta el XFA y las capas`);
    }
  });
});

/** Cabecera del spec §8.2 sin cambios y la nota de cada documento. */
function checkNotes(rows) {
  const [header, ...body] = rows;
  assert.equal(header.length, 14, "la cabecera del spec §8.2 no cambia");
  const col = (r, name) => r[header.indexOf(name)];
  for (const [name, note] of Object.entries(NOTE)) {
    const row = body.find((r) => col(r, "documento") === name);
    assert.ok(row, `${name} está en el reporte`);
    assert.equal(col(row, "nota"), note, `${name}: nota`);
  }
}
