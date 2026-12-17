// Lote 5a · spec E: argumentos de línea de órdenes, instancia única y encadenado. La app se lanza CON argumentos (arranque en frío) y
// con la instancia única activa; después se lanza el mismo binario otra vez, como haría «Abrir con» del Explorador o el descompresor,
// y se comprueba que la primera ventana recibe los archivos, sale al frente y que la segunda ejecución termina sola.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { APPDATA, DEST, ROOT, appPid, drop, joinButton, launchSecond, listDir, makeInput, page, resetApp, shot, sleep, trackCommands, useApp, waitFor, WORK, writeStore } from "./harness.mjs";

const [coldA, coldB] = makeInput([
  { name: "arg-a.pdf", pages: 1 },
  { name: "arg b con espacios ñ.pdf", pages: 2 },
]);
const notPdf = path.join(path.dirname(coldA), "falso.pdf");
fs.writeFileSync(notPdf, "esto no es un PDF");
const COLD_ARGS = [coldA, coldB, "--run", "--password=clave-e2e", path.join(WORK, "no-existe.pdf"), "relativa.pdf", String.raw`\\srv-e2e\comparte\a.pdf`, "https://x.test/a.pdf", notPdf];

const EXE_DEBUG = path.join(ROOT, "src-tauri", "target", "debug", "Vali-PDF-Batcher.exe");

useApp({ singleInstance: true, args: COLD_ARGS, settings: { onboarded: false } });

/** Estado de la ventana principal (la de título «Vali-PDF-Batcher») del proceso `pid`, por Win32: minimizada, al frente e hilos. */
const WIN32 = `
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class ValiWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public static IntPtr FindMain(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var s = new StringBuilder(256); GetWindowText(h, s, 256);
      if (p == pid && s.ToString() == "Vali-PDF-Batcher") { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
}
"@
`;

function win(action) {
  const pid = appPid();
  const script = `${WIN32}
$h = [ValiWin]::FindMain(${pid})
if ('${action}' -eq 'minimize') { [void][ValiWin]::ShowWindow($h, 6); Start-Sleep -Milliseconds 300 }
[uint32]$fp = 0
[void][ValiWin]::GetWindowThreadProcessId([ValiWin]::GetForegroundWindow(), [ref]$fp)
$fgName = if ($fp) { (Get-Process -Id $fp -ErrorAction SilentlyContinue).ProcessName } else { '' }
@{ found = ($h -ne [IntPtr]::Zero); iconic = [ValiWin]::IsIconic($h); foreground = ($fp -eq ${pid}); locked = ($fgName -eq 'LockApp'); threads = (Get-Process -Id ${pid}).Threads.Count } | ConvertTo-Json -Compress`;
  return JSON.parse(execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]).toString());
}

/** Lanzador de ejecuciones: un proceso de Node que espera la orden «go» por su entrada y lanza el binario una vez por archivo. */
const LAUNCHER = `
const { spawn } = require("node:child_process");
const [exe, list] = process.argv.slice(1);
const files = JSON.parse(list);
const env = { ...process.env }; delete env.VALI_E2E_NO_SINGLE;
process.stdout.write("ready\\n");
process.stdin.once("data", async () => {
  const exits = [];
  let lastSpawnAt = 0;
  for (const f of files) { const c = spawn(exe, [f], { stdio: "ignore", env }); lastSpawnAt = Date.now(); exits.push(new Promise((r) => c.on("exit", r))); }
  const codes = await Promise.all(exits);
  process.stdout.write(JSON.stringify({ lastSpawnAt, codes }) + "\\n");
  process.exit(0);
});`;

function startLauncher(files) {
  const child = spawn(process.execPath, ["-e", LAUNCHER, EXE_DEBUG, JSON.stringify(files)], { stdio: ["pipe", "pipe", "inherit"] });
  let out = "";
  let onReady;
  const ready = new Promise((r) => (onReady = r));
  const done = new Promise((resolve) =>
    child.stdout.on("data", (d) => {
      out += d;
      if (out.startsWith("ready")) onReady();
      const last = out.trim().split("\n").at(-1);
      if (last.startsWith("{")) resolve(JSON.parse(last));
    }),
  );
  return ready.then(() => ({ go: () => child.stdin.write("go\n"), done }));
}

/** Procesos del binario de la app que siguen vivos. */
const appProcesses = () =>
  execFileSync("tasklist", ["/FI", "IMAGENAME eq Vali-PDF-Batcher.exe", "/FO", "CSV", "/NH"]).toString().split(/\r?\n/).filter((l) => l.includes("Vali-PDF-Batcher.exe")).length;

/** Textos de todos los avisos (toasts) presentes, también los que sonner apila sin mostrar. */
const toastTexts = () => page.locator("[data-sonner-toast]").allTextContents();
const hasToast = async (text) => (await toastTexts()).some((t) => t.includes(text));
const waitToast = (text, ms = 20000) => waitFor(() => hasToast(text), `el aviso «${text}»`, ms);
const readSettings = () => JSON.parse(fs.readFileSync(path.join(APPDATA, "settings.json"), "utf8"));
const docName = (name) => page.getByText(name, { exact: true }).first();

describe("argumentos de línea de órdenes e instancia única (spec E)", () => {
  it("arranque con rutas: carga solo las válidas sin unir nada, avisa una vez de lo ignorado y no muestra la bienvenida", async () => {
    await docName("arg-a.pdf").waitFor({ timeout: 60000 });
    await docName("arg b con espacios ñ.pdf").waitFor();
    // Los cuatro avisos salen a la vez al arrancar: se leen en una sola instantánea (cada uno dura unos segundos).
    const expected = [
      "Se ignoraron 5 rutas: no existen, son de red o dispositivos, no son absolutas y no son PDF.",
      "Opción no reconocida: --run",
      "Opción no reconocida: --password",
      "Se añadieron 2 PDFs desde otra aplicación.",
    ];
    await waitFor(async () => {
      const texts = await toastTexts();
      return expected.every((e) => texts.some((t) => t.includes(e)));
    }, "los cuatro avisos del arranque");
    // Captura con los avisos todavía a la vista.
    await shot("283-argumentos-arranque");
    assert.equal(await page.getByRole("dialog").count(), 0, "la bienvenida de primera vez no aparece si llegan rutas");
    assert.equal(readSettings().onboarded, false, "onboarded no se marca");
    // Cargar no es ejecutar: ni archivo nuevo en el destino ni .part tras 5 s.
    await sleep(5000);
    assert.deepEqual(listDir(DEST), [], "ningún archivo en el destino");
    assert.deepEqual(listDir(path.dirname(coldA)).filter((f) => f.includes(".part")), [], "ningún .part junto a los originales");
    const everywhere = [await page.locator("body").innerText(), ...(await toastTexts()), ...listDir(APPDATA).filter((f) => f.endsWith(".json")).map((f) => fs.readFileSync(path.join(APPDATA, f), "utf8"))];
    assert.ok(everywhere.every((t) => !t.includes("clave-e2e")), "el valor de --password no aparece en la interfaz ni en los datos guardados");
  });

  it("segunda ejecución con la ventana minimizada: entrega sus PDFs (sin duplicados), trae la ventana al frente y termina", async () => {
    const [c, d, e] = makeInput([{ name: "seg-c.pdf", pages: 1 }, { name: "seg-d.pdf", pages: 1 }, { name: "seg-e.pdf", pages: 1 }]);
    assert.equal(win("minimize").iconic, true, "la ventana queda minimizada antes de la segunda ejecución");
    const second = await launchSecond([coldA.toUpperCase(), c, d, e]);
    assert.equal(second.code, 0, "la segunda ejecución termina con código 0");
    for (const n of ["seg-c.pdf", "seg-d.pdf", "seg-e.pdf", "arg-a.pdf", "arg b con espacios ñ.pdf"]) await docName(n).waitFor({ timeout: 30000 });
    await waitToast("Se añadieron 3 PDFs desde otra aplicación.");
    assert.equal(await page.getByText("arg-a.pdf", { exact: true }).count(), 1, "la ruta repetida (otra capitalización) no se duplica");
    assert.equal(appProcesses(), 1, "una sola instancia en el sistema");
    const state = win("state");
    assert.equal(state.found, true);
    assert.equal(state.iconic, false, "la ventana dejó de estar minimizada");
    // Con la sesión bloqueada (pantalla de bloqueo al frente) Windows no deja que NINGUNA ventana pase al frente: se anota y la
    // comprobación queda para la guía manual 7.18; con el escritorio desbloqueado se exige.
    if (state.locked) process.stdout.write("# sesión bloqueada (LockApp al frente): no se puede comprobar que la ventana pasa al frente\n");
    else assert.equal(state.foreground, true, "la ventana quedó al frente");
    process.stdout.write(`# segunda ejecución: ${second.ms} ms\n`);
    await shot("284-argumentos-segunda-instancia");
  });

  it("con documentos y destino ya elegidos, --dest y --profile se ignoran con aviso y no cambian nada", async () => {
    const before = readSettings().destination;
    const other = path.join(WORK, "otro-destino");
    const r = await launchSecond(["--dest", other, "--profile", "Facturas", "--", coldB]);
    assert.equal(r.code, 0);
    await waitToast("Se ignoró --dest porque ya hay un destino elegido.");
    await waitToast("Se ignoró --profile porque ya hay documentos cargados.");
    await waitToast("Los PDFs recibidos de otra aplicación ya estaban en la lista.");
    assert.equal(readSettings().destination, before);
    assert.equal(fs.existsSync(other), false, "validar --dest no crea la carpeta");
  });

  it("con la lista vacía, --profile aplica el perfil (sin mayúsculas ni acentos) y --dest fija el destino", async () => {
    await resetApp();
    writeStore("profiles", { schemaVersion: 1, activeId: "default", profiles: [{ id: "fac", name: "Facturación", rules: { maxPages: 7 }, updatedAt: 1 }] });
    await page.reload();
    await page.getByText("Arrastra tus PDFs o una carpeta").waitFor({ timeout: 60000 });
    const target = path.join(WORK, "salida-cli");
    const r = await launchSecond(["--profile", "FACTURACION", "--dest", target, coldA]);
    assert.equal(r.code, 0);
    await docName("arg-a.pdf").waitFor({ timeout: 30000 });
    await waitToast("Se aplicó el perfil «Facturación» recibido de otra aplicación.");
    await waitFor(() => readSettings().destination === target && readSettings().maxPages === 7, "destino y reglas del perfil guardados");
    assert.equal(await page.getByLabel("Máx. páginas por lote").inputValue(), "7");
    assert.equal(fs.existsSync(target), false, "fijar el destino no crea la carpeta: la crea la unión");
  });

  it("con una unión en curso los PDFs recibidos esperan y solo entran con «Añadirlos» al terminar", async () => {
    await resetApp();
    const many = makeInput(Array.from({ length: 30 }, (_, i) => ({ name: `lote-${String(i).padStart(2, "0")}.pdf`, pages: 1 })));
    await drop(many);
    await docName("lote-29.pdf").waitFor({ timeout: 60000 });
    await page.getByLabel("Máx. páginas por lote").fill("1");
    await waitFor(async () => (await joinButton().isEnabled()) === true, "Unir habilitado", 60000);
    await joinButton().click();
    await page.getByRole("button", { name: "Pausar" }).click();
    await page.getByText(/En pausa/).waitFor();
    const [late] = makeInput([{ name: "llega-tarde.pdf", pages: 1 }]);
    assert.equal((await launchSecond([late])).code, 0);
    const notice = page.getByTestId("launch-notice");
    await notice.getByText("Hay 1 PDF nuevo recibido de otra aplicación.").waitFor({ timeout: 30000 });
    await notice.getByText("Se podrán añadir cuando termine la unión en curso.").waitFor();
    assert.equal(await notice.getByRole("button", { name: "Añadirlos" }).count(), 0, "en plena unión no se ofrece añadirlos");
    await shot("285-argumentos-en-espera-union");
    await page.getByRole("button", { name: "Reanudar" }).click();
    await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 180000 });
    assert.equal(await docName("llega-tarde.pdf").count(), 0, "no entró a mitad de la corrida");
    await notice.getByRole("button", { name: "Añadirlos" }).click();
    await docName("llega-tarde.pdf").waitFor({ timeout: 30000 });
    assert.equal(await page.getByTestId("launch-notice").count(), 0, "el aviso desaparece al añadirlos");
    assert.equal(await docName("lote-00.pdf").count(), 0, "se añadieron a un lote nuevo");
  });

  it("100 ejecuciones en 1 s se juntan en una sola entrega y la app queda estable", async () => {
    await resetApp();
    const files = makeInput(Array.from({ length: 100 }, (_, i) => ({ name: `rafaga-${String(i).padStart(3, "0")}.pdf`, pages: 1 })));
    const tracked = await trackCommands(["take_launch_request"]);
    // Los avisos duran unos segundos: se anotan al aparecer para no depender de cuándo se miran.
    await page.evaluate(() => {
      window.__toastLog = [];
      new MutationObserver(() => {
        for (const t of document.querySelectorAll("[data-sonner-toast]")) if (!window.__toastLog.includes(t.textContent)) window.__toastLog.push(t.textContent);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    const baseline = win("state").threads;
    // Crear un proceso cuesta ≈ 90 ms en esta máquina (antivirus): desde un solo proceso, 100 tardarían ≈ 10 s. Diez lanzadores ya
    // arrancados reciben la orden a la vez y lanzan 10 cada uno: las 100 ejecuciones salen en ≈ 1 s, como un «Abrir con» masivo.
    const groups = Array.from({ length: 10 }, (_, g) => files.slice(g * 10, g * 10 + 10));
    const launchers = await Promise.all(groups.map((g) => startLauncher(g)));
    const started = Date.now();
    for (const l of launchers) l.go();
    const outcomes = await Promise.all(launchers.map((l) => l.done));
    const launchedIn = Math.max(...outcomes.map((o) => o.lastSpawnAt)) - started;
    const results = outcomes.flatMap((o) => o.codes.map((code) => ({ code })));
    assert.equal(results.length, 100);
    assert.ok(results.every((r) => r.code === 0), "las 100 ejecuciones terminan con código 0");
    await page.getByText("2 lotes · 100 págs").first().waitFor({ timeout: 60000 });
    await sleep(1500);
    // Cuándo recogió la interfaz, contado desde la orden de lanzar.
    const takes = (await tracked.calls()).map((c) => c.at - started);
    process.stdout.write(`# 100 ejecuciones lanzadas en ${launchedIn} ms; la interfaz recogió a los ${JSON.stringify(takes)} ms\n`);
    // Premisa: llegan dentro del tope de agrupado (3 s). Cuánto tarda este equipo en lanzar 100 procesos (~1–2 s según la carga) no es lo que se prueba.
    assert.ok(launchedIn < 2800, `las 100 ejecuciones llegan dentro del tope de agrupado de 3 s (${launchedIn} ms)`);
    const added = (await page.evaluate(() => window.__toastLog)).filter((t) => t.includes("desde otra aplicación"));
    assert.deepEqual(added, ["Se añadieron 100 PDFs desde otra aplicación."], "un solo aviso de entrega, con los 100");
    assert.equal(takes.length, 1, `una sola entrega (la interfaz recogió ${takes.length} veces)`);
    assert.equal(appProcesses(), 1, "solo queda la primera instancia");
    // Los hilos de análisis del motor terminan solos; tras asentarse no queda un hilo por ejecución recibida.
    await sleep(12000);
    const after = win("state").threads;
    process.stdout.write(`# hilos de la app: ${baseline} -> ${after}\n`);
    assert.ok(after - baseline <= 5, `sin fuga de hilos (${baseline} -> ${after})`);
    assert.equal(await page.getByRole("heading", { name: "Nuevo lote" }).count() > 0 || (await joinButton().count()) > 0, true, "la interfaz responde");
  });
});
