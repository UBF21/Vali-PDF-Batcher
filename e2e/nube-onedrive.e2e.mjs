// OneDrive «solo en la nube» con OneDrive REAL (spec §13). Se salta salvo con E2E_ONEDRIVE=1 y OneDrive con sesión iniciada: sube PDFs
// SINTÉTICOS (nunca facturas del corpus: van a la nube personal del usuario) a una subcarpeta de prueba propia dentro de la carpeta de
// OneDrive, espera a que OneDrive los sincronice, libera espacio (`attrib +U -P`) y comprueba con los atributos reales de Windows
// (RECALL_ON_DATA_ACCESS 0x400000 / RECALL_ON_OPEN 0x40000) que quedaron «solo en línea». Después la app debe avisarlos sin hidratarlos;
// al descargar uno de verdad (leerlo) ya se une. La subcarpeta se borra al terminar. Si OneDrive no sincroniza o no libera, FALLA con los atributos.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { buildPdf, DEST, drop, joinButton, listDir, page, pagesOf, resetApp, shot, sleep, useApp, waitFor } from "./harness.mjs";

useApp();

/** Cuenta personal de OneDrive: `{ UserEmail, LastSignInResult }` del registro (vacío si no hay). */
const account = (() => {
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Get-ItemProperty 'HKCU:/Software/Microsoft/OneDrive/Accounts/Personal' | Select-Object UserEmail,LastSignInResult | ConvertTo-Json -Compress"], { encoding: "utf8" });
    return JSON.parse(out);
  } catch {
    return {};
  }
})();
const folder = process.env.OneDrive ?? "";
const signedIn = Boolean(account.UserEmail) && account.LastSignInResult === 0 && folder !== "" && fs.existsSync(folder);
const skip = process.env.E2E_ONEDRIVE !== "1" ? "opt-in: define E2E_ONEDRIVE=1 (sube PDFs sintéticos a la nube del usuario)" : signedIn ? false : "OneDrive no tiene sesión iniciada";

const DIR = path.join(folder, "vali-pdf-batcher-prueba-nube");
const NAMES = ["sintetico-1.pdf", "sintetico-2.pdf", "sintetico-3.pdf"];
const RECALL = 0x400000 | 0x40000;
const attrs = (f) => Number(execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", `[int](Get-Item -LiteralPath '${f}' -Force).Attributes`], { encoding: "utf8" }).trim());
const online = (f) => (attrs(f) & RECALL) !== 0;
const hex = () => NAMES.map((n) => `${n}=0x${attrs(path.join(DIR, n)).toString(16)}`).join(" ");

describe("OneDrive real: archivos «solo en línea» (spec §13)", { skip }, () => {
  before(async () => {
    fs.mkdirSync(DIR, { recursive: true });
    NAMES.forEach((n, i) => fs.writeFileSync(path.join(DIR, n), buildPdf(`sintetico-${i + 1}`, 2)));
  });
  after(() => {
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    assert.ok(!fs.existsSync(DIR), "la subcarpeta de prueba se borró de OneDrive");
  });

  it("tras sincronizar y liberar espacio, quedan con RECALL_ON_DATA_ACCESS/RECALL_ON_OPEN; la app los avisa sin descargarlos y no los une", async () => {
    // OneDrive tarda en subirlos: se reintenta liberar espacio hasta que Windows los marque «solo en línea».
    const target = [path.join(DIR, NAMES[0]), path.join(DIR, NAMES[1])];
    await waitFor(
      () => {
        for (const f of target) if (!online(f)) execFileSync("attrib", ["+U", "-P", f], { stdio: "ignore" });
        return target.every(online);
      },
      `que OneDrive libere el espacio (atributos: ${hex()})`,
      180000,
    );
    assert.ok(!online(path.join(DIR, NAMES[2])), "el tercero sigue local");
    await resetApp();
    const all = NAMES.map((n) => path.join(DIR, n));
    await drop(all);
    for (const f of all) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    const notice = page.getByTestId("cloud-notice");
    await notice.waitFor();
    assert.match((await notice.textContent()) ?? "", /2 documentos están solo en la nube \(OneDrive\) y no se unirán/);
    assert.match((await page.locator("[data-row]").filter({ hasText: NAMES[0] }).textContent()) ?? "", /Solo en la nube · no se unirá/);
    await shot("214-onedrive-real-solo-en-linea");
    assert.ok(target.every(online), "analizar la lista no los descargó");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((f) => f.endsWith(".pdf"));
    assert.equal(lots.length, 1);
    assert.equal(pagesOf(path.join(DEST, lots[0])), 2, "solo el documento local de 2 páginas");
    assert.ok(target.every(online), "unir tampoco los descargó");
  });

  it("al descargar uno de verdad (leerlo, como «Mantener siempre en este dispositivo»), deja de estar en línea y la app ya lo une", async () => {
    const f = path.join(DIR, NAMES[0]);
    assert.ok(online(f));
    assert.ok(fs.readFileSync(f).length > 500); // dispara la descarga desde OneDrive
    await waitFor(() => !online(f), `que OneDrive lo hidrate (atributos: ${hex()})`, 120000);
    await resetApp();
    await drop([f, path.join(DIR, NAMES[2])]);
    await page.getByText(NAMES[0], { exact: true }).first().waitFor();
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    assert.equal(await page.getByTestId("cloud-notice").count(), 0, "ya no hay documentos solo en la nube");
    await sleep(300);
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    const lots = listDir(DEST).filter((x) => x.endsWith(".pdf"));
    assert.equal(pagesOf(path.join(DEST, lots[0])), 4, "los dos se unen");
  });
});
