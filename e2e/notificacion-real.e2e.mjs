// Notificación de Windows REAL (spec §5.20): sin sustituir el plugin ni el backend. La app termina una unión con la ventana sin foco
// y se comprueba en Windows (historial de avisos de WPN de Windows) que recibió el aviso con el texto del resultado.
// El binario de depuración se atribuye a PowerShell; el instalado (E2E_EXE) usa el AppUserModelID `vali.pdf.batcher`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APP_AUMID, copyReal, corpusPdfs, DEST, drop, forceFocus, joinButton, listDir, page, POWERSHELL_AUMID, resetApp, toastHistory, useApp, useRealNotifications, waitFor } from "./harness.mjs";

useApp();

const skip = corpusPdfs().length < 2 ? "sin corpus de facturas reales (define E2E_CORPUS)" : false;
const aumid = process.env.E2E_EXE ? APP_AUMID : POWERSHELL_AUMID;

describe("notificación de Windows real", { skip }, () => {
  it("al terminar una unión sin foco, Windows recibe el aviso con el resultado", async () => {
    await resetApp({ notifyOnFinish: true });
    await useRealNotifications();
    // Windows limita el historial por aplicación: al llenarse, la cantidad deja de crecer. Se compara por el id más alto, no por cuántos hay.
    const lastId = Math.max(0, ...toastHistory(aumid).map((t) => t.id));
    await forceFocus(false);
    const files = copyReal(2);
    await drop(files);
    await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
    await joinButton().click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
    assert.equal(listDir(DEST).filter((f) => f.endsWith(".pdf")).length, 1, "la unión sí se hizo");
    const toast = await waitFor(() => {
      const all = toastHistory(aumid);
      return all.find((t) => t.id > lastId && t.texts.includes("Unión terminada") && t.texts.includes("1 lote unido.")) ?? null;
    }, "el aviso «Unión terminada · 1 lote unido.» en el servicio de notificaciones de Windows", 15000);
    assert.ok(toast);
  });
});
