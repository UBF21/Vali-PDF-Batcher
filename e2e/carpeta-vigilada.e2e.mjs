// Lote 5b · spec G: carpeta vigilada. La app real vigila una carpeta temporal real; se sueltan PDFs sintéticos mientras corre (uno copiado
// por trozos, como un escáner lento) y se comprueba que la unión automática sale según el perfil, que la unión es correcta (páginas y
// contenido con qpdf), que lo ya unido no se repite, detener/reanudar, el rechazo del perfil con cifrado de salida, la carpeta que
// desaparece, los pendientes cifrados y la convivencia con una unión manual (cola sin mezclar eventos).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, TEST_PASSWORD, WORK, buildPdf, choose, drop, joinButton, listDir, makeInput, menuButton, notifyCalls, page, pagesOf, pageStream, pageStrings, rawInvoke, resetApp, shot, sleep, stubDialogs, useApp, waitFor, writeStore } from "./harness.mjs";

useApp();

const QUIET = 5;
/** Documentos (uno por lote) de la unión manual que ocupa el motor. */
const MANUAL = 80;
let seq = 0;
/** Carpeta de entrada nueva para cada prueba. */
function inbox() {
  const dir = path.join(WORK, `vigilada-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const lots = () => listDir(DEST).filter((f) => /^Lote_.*\.pdf$/i.test(f));
const pdf = (dir, name, pages) => fs.writeFileSync(path.join(dir, name), buildPdf(name.replace(/\.pdf$/, ""), pages));
const status = () => page.getByRole("status").filter({ hasText: /Apagada|Esperando|documento|Unión automática|En cola|Preparando/ }).first();

/** Deja la app limpia, siembra `watch.json` (y los perfiles si se dan) y abre la vista Vigilancia (Ctrl+6). */
async function openWatch(config, { profiles, settings } = {}) {
  await resetApp(settings);
  // El destino se elige con el selector de carpetas: existe. (Si desaparece, la corrida se aborta y la vigilancia se pausa: spec §2.3.5.)
  fs.mkdirSync(DEST, { recursive: true });
  writeStore("watch", { schemaVersion: 1, config: { recursive: true, profileId: "default", quietSecs: QUIET, minDocs: 1, maxWaitMins: 0, notify: true, autostart: false, dest: DEST, ...config } });
  if (profiles) writeStore("profiles", { schemaVersion: 1, activeId: "default", profiles });
  await page.reload();
  await page.getByText(/Arrastra tus PDFs o una carpeta/).first().waitFor({ timeout: 60000 });
  await page.keyboard.press("Control+6");
  await page.getByRole("heading", { level: 1, name: "Carpeta vigilada" }).waitFor();
}

/** El indicador permanente de la barra lateral (con la barra plegada, su icono con la ruta en el nombre). */
const indicator = (folder) => page.locator("[data-sidebar=footer]").getByRole("button", { name: folder ? `Vigilando: ${folder}` : /^Vigilando:/ });

async function startWatching(folder) {
  await page.getByRole("button", { name: "Vigilar ahora" }).click();
  await indicator(folder).waitFor();
}

/** Escribe `bytes` en `target` por trozos cada `everyMs` (copia lenta), y espera a terminar. */
async function slowCopy(target, bytes, chunks, everyMs, onChunk) {
  const size = Math.ceil(bytes.length / chunks);
  for (let i = 0; i < chunks; i++) {
    fs.appendFileSync(target, bytes.subarray(i * size, (i + 1) * size));
    await sleep(everyMs);
    await onChunk?.(i);
  }
}

const readStore = (name) => JSON.parse(fs.readFileSync(path.join(APPDATA, `${name}.json`), "utf8"));

describe("carpeta vigilada (spec G)", () => {
  it("une sola lo que llega según el perfil, sin tomar un PDF a medio copiar, lo registra y no lo repite", async () => {
    const folder = inbox();
    await openWatch({ folder: "", minDocs: 3 });
    // La carpeta se elige con el selector del sistema (sustituido): el mismo camino que una persona.
    await stubDialogs({ open: folder });
    await page.getByRole("button", { name: "Elegir… Carpeta a vigilar" }).click();
    await page.getByText(folder, { exact: true }).waitFor();
    await shot("299-vigilancia-configurada");
    await startWatching(folder);
    assert.equal(await status().textContent(), "Esperando archivos…");

    pdf(folder, "a.pdf", 1);
    pdf(folder, "b.pdf", 2);
    const slow = buildPdf("escaner", 3);
    const target = path.join(folder, "escaner.pdf");
    await slowCopy(target, slow, 6, 1500, async (i) => {
      assert.deepEqual(lots(), [], `trozo ${i + 1}: nada se une mientras el escáner sigue escribiendo`);
      if (i === 3) {
        await waitFor(async () => /documentos detectados · estabilizándose/.test((await status().textContent()) ?? ""), "el estado «estabilizándose»");
        await shot("300-vigilancia-estabilizandose");
      }
    });
    const finished = Date.now();
    await waitFor(() => lots().length === 1, "la unión automática", (QUIET + 15) * 1000);
    assert.ok(Date.now() - finished <= (QUIET + 10) * 1000, `en ≤ quiet + margen (${Date.now() - finished} ms)`);
    const lot = path.join(DEST, lots()[0]);
    await waitFor(() => !fs.existsSync(`${lot}.part`), "el lote sellado");
    assert.equal(pagesOf(lot), 6, "1 + 2 + 3 páginas: el PDF lento entró completo");
    const texts = [1, 2, 3, 4, 5, 6].map((n) => pageStrings(pageStream(lot, n)).join(" "));
    assert.deepEqual(texts, ["a p1", "b p1", "b p2", "escaner p1", "escaner p2", "escaner p3"], "orden natural del perfil predeterminado");

    await waitFor(async () => (await page.getByText(/3 PDFs · 1 lotes · correcta/).count()) > 0, "la fila del registro");
    assert.ok((await notifyCalls()).some((n) => n.title === "Carpeta vigilada" && n.body === "Se unieron 3 PDFs en 1 lotes."), "notificación (simulada)");
    await page.getByRole("region", { name: "Ejecuciones automáticas" }).scrollIntoViewIfNeeded();
    await shot("301-vigilancia-registro");
    // La huella queda guardada: ni esta pasada ni la siguiente la vuelven a unir.
    await waitFor(() => readStore("watch").processed.length === 3, "las 3 huellas guardadas en watch.json");
    await sleep((QUIET + 5) * 1000);
    assert.equal(lots().length, 1, "lo ya unido no se vuelve a unir");

    await page.getByRole("button", { name: "Ver en Historial" }).click();
    await page.getByRole("heading", { level: 1, name: "Historial" }).waitFor();
    await page.getByText(/Automática \(carpeta vigilada\)/).first().waitFor();
    await shot("302-historial-automatica");

    // Detener y volver a vigilar (con un nuevo mínimo de 1): solo el PDF nuevo se une; lo procesado viaja a Rust y se respeta.
    await page.keyboard.press("Control+6");
    await page.getByRole("button", { name: "Detener" }).first().click();
    await page.getByRole("button", { name: "Vigilar ahora" }).waitFor();
    const min = page.getByRole("spinbutton", { name: "Mínimo de documentos" });
    await min.fill("1");
    await min.press("Enter");
    pdf(folder, "d.pdf", 4);
    await sleep((QUIET + 3) * 1000);
    assert.equal(lots().length, 1, "detenida: nada se une");
    await startWatching(folder);
    await waitFor(() => lots().length === 2, "la segunda unión (solo el nuevo)", (QUIET + 15) * 1000);
    const second = path.join(DEST, lots().find((f) => path.join(DEST, f) !== lot));
    await waitFor(() => !fs.existsSync(`${second}.part`), "el segundo lote sellado");
    assert.equal(pagesOf(second), 4, "solo d.pdf: lo ya unido no se repite tras detener y reanudar");
    // El Historial se guarda tras registrar la corrida: se espera a que esté en disco.
    const history = await waitFor(() => (readStore("history").entries.length === 2 ? readStore("history").entries : null), "las dos corridas en history.json");
    assert.ok(history.every((e) => e.auto === true), "las dos corridas, automáticas en el Historial");
  });

  it("un perfil con cifrado de salida se rechaza (interfaz y motor) y el motor rechaza red, raíz y destino dentro", async () => {
    const folder = inbox();
    const profiles = [{ id: "cif", name: "Con cifrado", rules: { encryptOutput: true }, updatedAt: 1 }];
    await openWatch({ folder }, { profiles });
    await choose("Perfil a aplicar", "Con cifrado");
    await page.getByRole("button", { name: "Vigilar ahora" }).click();
    await page.getByRole("alert").filter({ hasText: "No se puede vigilar con el cifrado de salida activo: nadie podría escribir la contraseña." }).waitFor();
    assert.equal(await indicator().count(), 0, "no arranca");
    await shot("303-vigilancia-rechazo-cifrado");
    const cfg = { folder, recursive: true, quietSecs: 5, minDocs: 1, maxWaitMins: 0, dest: DEST, originalsDir: null, encryptOutput: false };
    const tries = [
      [{ ...cfg, encryptOutput: true }, "No se puede vigilar con cifrado de salida"],
      [{ ...cfg, folder: String.raw`\\srv-e2e\comparte\entrada` }, "Solo se pueden vigilar carpetas del equipo, no de red."],
      [{ ...cfg, folder: "C:\\" }, "No se puede vigilar la raíz de una unidad."],
      [{ ...cfg, dest: path.join(folder, "Unidos") }, "La carpeta vigilada no puede ser la de destino ni la de procesados."],
      [{ ...cfg, originalsDir: path.join(folder, "Procesados") }, "La carpeta vigilada no puede ser la de destino ni la de procesados."],
    ];
    for (const [config, text] of tries) {
      const r = await rawInvoke("watch_start", { config, processed: [], locale: "es" });
      assert.ok(r.error?.includes(text), `${JSON.stringify(config)} → ${r.error}`);
    }
  });

  it("si la carpeta vigilada desaparece (disco retirado), se pausa con el motivo, avisa y se reanuda al volver", async () => {
    const folder = inbox();
    await openWatch({ folder });
    await startWatching(folder);
    fs.rmSync(folder, { recursive: true, force: true });
    await page.getByRole("alert").filter({ hasText: "En pausa: La carpeta ya no existe" }).waitFor({ timeout: 15000 });
    assert.equal(await indicator().count(), 0, "el indicador desaparece");
    assert.ok((await notifyCalls()).some((n) => n.body === "En pausa: La carpeta ya no existe"));
    assert.equal((await rawInvoke("watch_status", {})).ok.active, false, "el hilo terminó");
    await shot("304-vigilancia-pausa-carpeta");
    fs.mkdirSync(folder, { recursive: true });
    pdf(folder, "vuelve.pdf", 2);
    await startWatching(folder);
    await waitFor(() => lots().length === 1, "la unión al reanudar", (QUIET + 15) * 1000);
  });

  it("un cifrado queda en la carpeta y en «Pendientes de la vigilancia»; los demás se unen y «Abrir en un lote» lo carga", async () => {
    const folder = inbox();
    await openWatch({ folder, minDocs: 2 });
    await startWatching(folder);
    const [enc] = makeInput([{ name: "cifrado.pdf", pages: 1, encrypt: TEST_PASSWORD }]);
    pdf(folder, "claro.pdf", 2);
    fs.copyFileSync(enc, path.join(folder, "cifrado.pdf"));
    await waitFor(() => lots().length === 1, "la unión del PDF en claro", (QUIET + 15) * 1000);
    await page.getByText("Pendientes de la vigilancia").waitFor({ timeout: 15000 });
    assert.equal(pagesOf(path.join(DEST, lots()[0])), 2, "solo el PDF en claro");
    assert.ok(fs.existsSync(path.join(folder, "cifrado.pdf")), "el cifrado sigue en la carpeta");
    assert.ok((await notifyCalls()).some((n) => n.body === "Se unieron 1 PDFs en 1 lotes. 1 PDFs necesitan atención."));
    await shot("305-vigilancia-pendientes");
    await page.getByRole("button", { name: "Abrir en un lote" }).click();
    await page.getByText("cifrado.pdf", { exact: true }).first().waitFor();
    await waitFor(() => readStore("watch").pending.length === 0, "los pendientes resueltos en watch.json");
    await sleep((QUIET + 3) * 1000);
    assert.equal(lots().length, 1, "el pendiente no se reintenta solo");
  });

  it("con una unión manual en curso la automática espera en cola y arranca al terminar, sin mezclar resultados", async () => {
    const folder = inbox();
    await openWatch({ folder }, { settings: { maxPages: 1 } });
    await startWatching(folder);
    const manual = makeInput(Array.from({ length: MANUAL }, (_, i) => ({ name: `m${String(i).padStart(2, "0")}.pdf`, pages: 1 })));
    await menuButton("Lotes").click();
    await drop(manual);
    await page.getByRole("button", { name: `Unir ${MANUAL} lotes` }).waitFor({ timeout: 60000 });
    await joinButton().click();
    // Se pausa en cuanto aparece la unión: la pausa surte efecto entre lotes y la manual queda a mitad, ocupando el motor.
    await page.getByRole("button", { name: "Pausar" }).click();
    await page.getByText(/En pausa/).first().waitFor();
    pdf(folder, "auto.pdf", 3);
    await page.keyboard.press("Control+6");
    await waitFor(async () => (await status().textContent()) === "En cola: hay una unión manual en curso.", "«En cola»", (QUIET + 20) * 1000);
    await shot("306-vigilancia-en-cola");
    const frozen = lots().length;
    await menuButton("Lotes").click();
    // Se reanuda la manual por el mismo comando que usa el botón (al volver a la vista, el botón de la escena se monta de nuevo).
    assert.ok("ok" in (await rawInvoke("pause_merge", { paused: false })));
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
    assert.ok(frozen < MANUAL, `la manual quedó en pausa a mitad (${frozen} de ${MANUAL})`);
    // La automática llega después, con su propio lote de 3 páginas.
    await waitFor(() => lots().length === MANUAL + 1, "la automática tras la manual", 60000);
    const auto = lots().map((f) => path.join(DEST, f)).find((f) => pagesOf(f) === 3);
    assert.ok(auto, "el lote automático tiene sus 3 páginas");
    const history = await waitFor(() => (readStore("history").entries.length === 2 ? readStore("history").entries : null), "las dos corridas en history.json");
    assert.deepEqual(history.map((e) => Boolean(e.auto)).sort(), [false, true], "una manual y una automática, cada una con su resultado");
    assert.equal(history.find((e) => !e.auto).totals.lots, MANUAL, "el resultado manual no incluye la automática");
    assert.equal(history.find((e) => e.auto).totals.lots, 1);
  });
});
