// Arnés compartido del e2e de interfaz: lanza la app real (Tauri + WebView2), siembra datos y ofrece utilidades.
// Requiere `pnpm dev` (Vite) y el binario de depuración compilado (`cargo build` en src-tauri).
// Los datos reales de la app se respaldan antes de cada archivo de pruebas y se restauran al terminar.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";

export const ROOT = path.resolve(import.meta.dirname, "..");
const DEV_URL = process.env.E2E_DEV_URL ?? "http://localhost:1420";
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9334);
// E2E_EXE apunta a un binario ya construido (p. ej. el instalado): usa su interfaz embebida en vez de Vite.
const CUSTOM_EXE = process.env.E2E_EXE;
const EXE = CUSTOM_EXE ?? path.join(ROOT, "src-tauri", "target", "debug", "Vali-PDF-Batcher.exe");
const APP_URL = CUSTOM_EXE ? "http://tauri.localhost" : DEV_URL;
export const RELEASE_EXE = path.join(ROOT, "src-tauri", "target", "release", "Vali-PDF-Batcher.exe");
export const QPDF = path.join(path.dirname(EXE), "qpdf.exe");

export const APPDATA = path.join(process.env.APPDATA ?? "", "vali.pdf.batcher");
export const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-e2e-"));
export const DEST = path.join(WORK, "destino");
const FIX = path.join(WORK, "fixtures");
const BACKUP = path.join(WORK, "appdata-backup");
export const SHOTS = path.join(ROOT, "docs", "design", "screenshots");
/** Contraseña inventada solo para las pruebas. */
export const TEST_PASSWORD = "clave-e2e";

// Las secciones del panel de reglas parten todas abiertas y el panel desplegado (también en ventana angosta): los e2e que
// tocan cualquier regla no tienen que abrirlas. Los e2e del acordeón piden su estado con resetApp({ rulesOpen: [...] }).
const BASE_SETTINGS = { destination: DEST, language: "es", onboarded: true, rulesOpen: ["limits", "order", "output", "extras"], rulesPanelOpen: true, notifyOnFinish: false };

/** Ventana de la app; es un enlace vivo: se asigna al lanzar. */
export let page;
let app;
let browser;
let seq = 0;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const exists = (...p) => fs.existsSync(path.join(...p));
export const listDir = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

export async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`Tiempo agotado esperando: ${what}${last ? ` (${last.message})` : ""}`);
}

// ---------------------------------------------------------------------------------------------
// PDFs de prueba (mismos que genera el motor: válidos para qpdf y PDFium)
// ---------------------------------------------------------------------------------------------

/** Un flujo sin filtro con su `/Length`. */
const rawStream = (data) => `<< /Length ${Buffer.byteLength(data)} >>\nstream\n${data}\nendstream`;

/**
 * Lo que la unión no conserva (spec §17 R2), como lo detecta el motor: `signed` (campo `/FT /Sig` con `/V` → `/Sig` con `/ByteRange` y
 * `/Contents`, sin criptografía real), `xfa` (`/AcroForm /XFA` con dos paquetes) o `layers` (`/OCProperties` con una capa oculta).
 * Devuelve lo que se añade al catálogo y los objetos nuevos, numerados desde `first`.
 */
function exoticParts(kind, first) {
  if (kind === "signed") {
    const sig = `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 100 400 200] /Contents <3082${"0".repeat(256)}> /M (D:20261217120000Z) >>`;
    return { catalog: ` /AcroForm << /Fields [${first} 0 R] /SigFlags 3 >>`, objs: [[first, `<< /FT /Sig /T (Firma1) /V ${first + 1} 0 R >>`], [first + 1, sig]] };
  }
  if (kind === "xfa") {
    const template = rawStream('<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="f"/></template>');
    return { catalog: ` /AcroForm << /Fields [] /XFA [(template) ${first} 0 R (datasets) ${first + 1} 0 R] >>`, objs: [[first, template], [first + 1, rawStream("<xfa:datasets/>")]] };
  }
  if (kind === "layers") return { catalog: ` /OCProperties << /OCGs [${first} 0 R] /D << /OFF [${first} 0 R] >> >>`, objs: [[first, "<< /Type /OCG /Name (Oculta) >>"]] };
  return { catalog: "", objs: [] };
}

/**
 * `opts` (spec C, páginas en blanco; números de página desde 1): `blank` = sin ningún objeto, `link` = en blanco pero con una anotación
 * de enlace, `faint` = solo una marca diminuta de tinta, `solid` = páginas con un bloque de tinta
 * grande (una factura de verdad no es una etiqueta de 24 pt: con solo eso saldría «casi en blanco»).
 * Spec F (tamaño de página): `size` = [ancho, alto] en pt de la MediaBox (595×842 por defecto) y `rotate` = /Rotate de cada página.
 * Spec §17 R2: `exotic` = "signed" | "xfa" | "layers" (ver `exoticParts`).
 */
export function buildPdf(label, pages, opts = {}) {
  const blank = new Set(opts.blank ?? []);
  const withLink = new Set(opts.link ?? []);
  const faint = new Set(opts.faint ?? []);
  const solid = opts.solid ?? false;
  const [width, height] = opts.size ?? [595, 842];
  const rotate = opts.rotate ? ` /Rotate ${opts.rotate}` : "";
  const pageId = (i) => 4 + i;
  const contentId = (i) => 4 + pages + i;
  const linkId = (i) => 4 + 2 * pages + i;
  const objs = [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${pages} >>`],
    [3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
  ];
  for (let i = 0; i < pages; i++) {
    const annots = withLink.has(i + 1) ? ` /Annots [${linkId(i)} 0 R]` : "";
    objs.push([pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}]${rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId(i)} 0 R${annots} >>`]);
  }
  for (let i = 0; i < pages; i++) {
    const text = blank.has(i + 1) || withLink.has(i + 1) ? "" : faint.has(i + 1) ? "BT /F1 6 Tf 60 400 Td (fin) Tj ET" : `BT /F1 24 Tf 60 ${height - 82} Td (${label} p${i + 1}) Tj ET${solid ? " 0.3 g 60 300 475 300 re f" : ""}`;
    objs.push([contentId(i), `<< /Length ${text.length} >>\nstream\n${text}\nendstream`]);
  }
  for (let i = 0; i < pages; i++) {
    if (withLink.has(i + 1)) objs.push([linkId(i), "<< /Type /Annot /Subtype /Link /Rect [60 60 200 100] /Border [0 0 0] >>"]);
  }
  // Numerados tras los demás, para que la tabla de referencias (que asume números seguidos) siga siendo exacta.
  const exotic = exoticParts(opts.exotic, objs.length + 1);
  objs[0][1] = `<< /Type /Catalog /Pages 2 0 R${exotic.catalog} >>`;
  objs.push(...exotic.objs);
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (const [id, body] of objs) {
    offsets.push(Buffer.byteLength(out));
    out += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  const size = objs.length + 1;
  out += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}

/** Escribe `bytes` cifrados con qpdf (la salida 3 de qpdf son solo avisos). */
function writeEncrypted(dir, name, bytes, password) {
  const target = path.join(dir, name);
  const plain = path.join(dir, `tmp_${name}`);
  fs.writeFileSync(plain, bytes);
  try {
    execFileSync(QPDF, ["--encrypt", password, password, "256", "--", plain, target], { stdio: "ignore" });
  } catch (e) {
    if (e.status !== 3) throw e;
  }
  fs.rmSync(plain);
  return target;
}

function writeSpec(dir, { name, pages, encrypt, damage, blank, link, faint, solid, size, rotate, exotic }) {
  const bytes = buildPdf(name.replace(/.pdf$/i, ""), pages, { blank, link, faint, size, rotate, exotic, solid: solid ?? !!(blank || link || faint) });
  if (encrypt) return writeEncrypted(dir, name, bytes, encrypt);
  const target = path.join(dir, name);
  fs.writeFileSync(target, damage ? bytes.subarray(0, Math.floor(bytes.length / 2)) : bytes);
  return target;
}

/** Crea una carpeta de entrada propia de la prueba con los PDFs indicados: `{ name, pages, encrypt?, damage? }`. */
export function makeInput(specs) {
  const dir = path.join(WORK, `entrada-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return specs.map((spec) => writeSpec(dir, spec));
}

/** Registro de las llamadas al plugin opener que el binario de depuracion habria hecho (open<TAB>ruta / reveal<TAB>ruta). */
export const OPENER_LOG = path.join(WORK, "opener.log");
/** Llamadas al opener desde el ultimo clearOpenerLog(): [{ action: "open" | "reveal", path }]. */
export function openerCalls() {
  if (!fs.existsSync(OPENER_LOG)) return [];
  return fs.readFileSync(OPENER_LOG, "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
    const [action, ...rest] = l.split("\t");
    return { action, path: rest.join("\t") };
  });
}
export const clearOpenerLog = () => fs.rmSync(OPENER_LOG, { force: true });

export function writeStore(name, value) {
  fs.mkdirSync(APPDATA, { recursive: true });
  fs.writeFileSync(path.join(APPDATA, `${name}.json`), JSON.stringify(value));
}

function killApp() {
  if (!app?.pid) return;
  try {
    execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* ya había cerrado */
  }
}

const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

// Vite en reposo puede tardar más de 2 s en contestar la primera petición: se reintenta hasta `ms` antes de darlo por caído.
async function reachableWithin(url, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await reachable(url)) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function launch(opts = {}) {
  const exe = opts.exe ?? EXE;
  const embedded = Boolean(opts.exe) || Boolean(CUSTOM_EXE);
  const appUrl = embedded ? "http://tauri.localhost" : APP_URL;
  if (!embedded) assert.ok(await reachableWithin(DEV_URL), `Vite no está corriendo en ${DEV_URL} (ejecuta \`pnpm dev\`)`);
  assert.ok(fs.existsSync(exe), `Falta el binario: ${exe} (ejecuta cargo build en src-tauri)`);
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
    WEBVIEW2_USER_DATA_FOLDER: path.join(WORK, "webview"),
    // Solo en el binario de depuración: abrir/mostrar se anota aquí en vez de abrir el Explorador (en release se ignora).
    VALI_OPENER_LOG: OPENER_LOG,
    // Solo depuración: sin instancia única (spec E, R-E1). Las pruebas abren y cierran la app muchas veces y no deben entregar sus
    // argumentos a otra ventana abierta; `opts.singleInstance` la deja activa para probarla.
    VALI_E2E_NO_SINGLE: "1",
    // Solo depuración: ajustes del motor que una prueba concreta necesita (p. ej. un disco pequeño imaginario).
    ...(opts.env ?? {}),
  };
  if (opts.singleInstance) delete env.VALI_E2E_NO_SINGLE;
  // `opts.args`: la línea de órdenes de la app (spec E), como la pasaría el Explorador o el descompresor. Sin shell.
  app = spawn(exe, opts.args ?? [], { stdio: "ignore", env });
  const cdp = `http://127.0.0.1:${CDP_PORT}`;
  // Arranque en frío con la CPU ocupada (otra compilación, antivirus…): el límite es un tope, no una espera; en una máquina libre sale a los pocos segundos.
  await waitFor(() => reachable(`${cdp}/json/version`), "puerto de depuración de WebView2", 90000);
  browser = await chromium.connectOverCDP(cdp, { timeout: 90000 });
  page = await waitFor(() => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith(appUrl)), "la ventana de la app", 90000);
  page.setDefaultTimeout(15000);
  // Causa raíz de la intermitencia del e2e: con la CPU ocupada (p. ej. un `cargo` en paralelo) Vite tarda más de los 15 s por omisión en
  // servir los módulos tras `page.reload()` y el evento «load» no llega a tiempo (TimeoutError en resetApp). Las navegaciones tienen su propio margen.
  page.setDefaultNavigationTimeout(90000);
  await installDialogStub();
  // La app guarda sus ajustes iniciales al arrancar: se espera a que se asiente antes de sembrar.
  await sleep(1500);
}

/** Proceso de la app lanzada por `useApp` (para comprobar su ventana o que no haya otro). */
export const appPid = () => app?.pid;

/**
 * Lanza el binario OTRA vez con `args`, como haría el Explorador («Abrir con») o el descompresor, con la app ya abierta (spec E §3.2).
 * Con la instancia única activa, esta segunda ejecución entrega sus argumentos a la primera y termina: se resuelve con su código de
 * salida y lo que tardó; si no termina en `ms`, se mata y la promesa falla.
 */
export function launchSecond(args, ms = 30000) {
  const env = { ...process.env };
  delete env.VALI_E2E_NO_SINGLE;
  const started = Date.now();
  const child = spawn(EXE, args, { stdio: "ignore", env });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`la segunda ejecución no terminó en ${ms} ms`));
    }, ms);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, ms: Date.now() - started });
    });
  });
}

/** Registra el ciclo de vida de la app para el archivo de pruebas que lo llama. */
/** `opts.exe`: binario con la interfaz embebida (p. ej. el de `target/release`, que lleva el build de producción); sin él, el de depuración con Vite. */
/** `opts.args`/`opts.singleInstance`: línea de órdenes e instancia única (ver `launch`); `opts.settings`: ajustes con los que arranca. */
export function useApp(opts = {}) {
  before(async () => {
    // El `after` de una suite anterior del mismo archivo borra WORK: se recrea para alojar la copia de los datos reales.
    fs.mkdirSync(WORK, { recursive: true });
    if (fs.existsSync(APPDATA)) fs.renameSync(APPDATA, BACKUP);
    if (opts.settings) writeStore("settings", { ...BASE_SETTINGS, ...opts.settings });
    await launch(opts);
  });

  after(async () => {
    await browser?.close().catch(() => {});
    killApp();
    await sleep(1500);
    // Primero se devuelven los datos reales de la app; borrar el temporal es solo limpieza.
    fs.rmSync(APPDATA, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    if (fs.existsSync(BACKUP)) fs.renameSync(BACKUP, APPDATA);
    try {
      fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (e) {
      process.stderr.write(`No se pudo borrar ${WORK}: ${e.code ?? e.message}\n`);
    }
  });

  beforeEach((t) => {
    t.after(async () => {
      if (t.passed !== false) return;
      const dir = path.join(ROOT, "e2e", "artifacts");
      fs.mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, `${t.name.replace(/\W+/g, "_").slice(0, 60)}.png`) }).catch(() => {});
    });
  });
}

/** Restablece datos y recarga: cada prueba arranca de un estado conocido. */
export async function resetApp(settings = {}) {
  fs.rmSync(DEST, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  writeStore("settings", { ...BASE_SETTINGS, ...settings });
  writeStore("profiles", []);
  writeStore("history", []);
  // La memoria del orden manual acumula rutas entre sesiones (tope LRU de 5 000): cada prueba empieza sin la de las anteriores.
  fs.rmSync(path.join(APPDATA, "memory.json"), { force: true });
  // La carpeta vigilada (spec G) no se arrastra de una prueba a otra: sin configuración ni huellas; al recargar, la app detiene el sondeo.
  fs.rmSync(path.join(APPDATA, "watch.json"), { force: true });
  await page.reload();
  await page.getByText(/Arrastra tus PDFs o una carpeta|Drag your PDFs or a folder here/).first().waitFor({ timeout: 60000 });
}

/** Elige una opción de un Select de shadcn (Radix): abre el combobox por su nombre y pulsa la opción por su texto exacto. */
export async function choose(comboName, optionName) {
  await page.getByRole("combobox", { name: comboName, exact: true }).click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
}

/** Captura de referencia para docs/design/screenshots (se versiona: es evidencia de la interfaz real). */
export async function shot(name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await sleep(400); // deja terminar las animaciones de entrada
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/** Emite el evento nativo de soltar archivos sobre la ventana. */
export async function drop(paths) {
  // La app registra su escucha de «soltar» de forma asíncrona: se le da margen.
  await sleep(350);
  await page.evaluate(
    (p) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: p, position: { x: 20, y: 20 } } }),
    paths,
  );
}

export const joinButton = () => page.getByRole("button", { name: /^Unir/ });
export const menuButton = (name) => page.locator("[data-sidebar=menu-button]").filter({ hasText: name });

// ---------------------------------------------------------------------------------------------
// Corpus real (facturas electrónicas): casos de uso reales, no PDFs inventados
// ---------------------------------------------------------------------------------------------

const DEFAULT_CORPUS = path.resolve(ROOT, "..", "facturacion-varios-migracion");
export const CORPUS = process.env.E2E_CORPUS ?? DEFAULT_CORPUS;

/** PDFs reales del corpus (ordenados), o `[]` si la máquina no lo tiene: esas pruebas se saltan. */
export function corpusPdfs() {
  if (!fs.existsSync(CORPUS)) return [];
  return fs
    .readdirSync(CORPUS, { recursive: true })
    .map(String)
    .filter((f) => f.toLowerCase().endsWith(".pdf"))
    .map((f) => path.join(CORPUS, f))
    .sort();
}

/** Ejecuta qpdf y devuelve su salida; la 3 (solo avisos) cuenta como éxito. */
export function qpdf(...args) {
  try {
    return execFileSync(QPDF, args).toString();
  } catch (e) {
    if (e.status === 3) return String(e.stdout ?? "");
    throw e;
  }
}

export const pagesOf = (file) => Number(qpdf("--show-npages", file).trim());

/** Texto crudo (latin1: los acentos WinAnsi se leen como en el PDF) del flujo de contenido de la página `n` (desde 1), descomprimido por qpdf. */
export function pageStream(file, n) {
  const contents = JSON.parse(qpdf("--json=2", "--json-key=pages", file)).pages[n - 1].contents[0];
  return execFileSync(QPDF, [`--show-object=${contents.split(" ")[0]}`, "--filtered-stream-data", file], { maxBuffer: 1 << 26 }).toString("latin1");
}

/** Las cadenas `(…) Tj` de un flujo de contenido, en orden (para leer la hoja índice). */
export const pageStrings = (stream) => [...stream.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));

/** Copia las `n` primeras facturas reales (con sus nombres verdaderos) a una carpeta propia de la prueba. */
export function copyReal(n) {
  const dir = path.join(WORK, `real-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return corpusPdfs().slice(0, n).map((src) => {
    const target = path.join(dir, path.basename(src));
    fs.copyFileSync(src, target);
    return target;
  });
}

/** Módulo que sustituye a `@tauri-apps/plugin-dialog`: responde lo que haya en `window.__dialogAnswers`. */
const DIALOG_STUB = `
const answer = (key, options) => {
  (window.__dialogCalls ??= []).push({ cmd: key, args: { options } });
  return Promise.resolve((window.__dialogAnswers ?? {})[key] ?? null);
};
export const open = (options) => answer("open", options);
export const save = (options) => answer("save", options);
export const message = () => Promise.resolve();
export const ask = () => Promise.resolve(true);
export const confirm = () => Promise.resolve(true);
`;

/** Módulo que sustituye a `@tauri-apps/plugin-notification`: no muestra nada en el escritorio y registra lo que se enviaría. */
const NOTIFY_STUB = `
export const isPermissionGranted = () => Promise.resolve(true);
export const requestPermission = () => Promise.resolve("granted");
export const sendNotification = (options) => { (window.__notifyCalls ??= []).push(options); };
`;

/** Intercepta la carga del módulo de diálogos (solo con Vite: el binario de producción lo lleva empaquetado). */
async function installDialogStub() {
  await page.route(/plugin-dialog/, (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: DIALOG_STUB }));
  await page.route(/plugin-notification/, (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: NOTIFY_STUB }));
}

/**
 * Sustituye los diálogos nativos de Windows (elegir archivos/carpeta, guardar como) por una respuesta fija,
 * dejando el resto del puente Tauri y el backend reales. `answers`: { open?: valor, save?: valor }; por ejemplo
 * `{ open: ["C:\ruta\a.pdf"] }` (varios archivos) o `{ open: "C:\carpeta" }`. Las llamadas se leen con `dialogCalls()`.
 */
export async function stubDialogs(answers) {
  await page.evaluate((a) => {
    window.__dialogAnswers = a;
    window.__dialogCalls = [];
  }, answers);
}

export const dialogCalls = () => page.evaluate(() => window.__dialogCalls ?? []);

/** Notificaciones que la app habría enviado a Windows (el módulo de notificaciones está sustituido: no sale nada al escritorio). */
export const notifyCalls = () => page.evaluate(() => window.__notifyCalls ?? []);
/** Fuerza lo que la ventana responde a «¿tengo el foco?» (la app decide notificar según `document.hasFocus()`). */
export const forceFocus = (focused) => page.evaluate((v) => { document.hasFocus = () => v; }, focused);

/**
 * Intercepta comandos Tauri concretos en la ventana: el puente los envía con `fetch` a http://ipc.localhost/<comando>,
 * y aquí se sustituye `window.fetch` para que esos no lleguen al backend (responden «null») y queden registrados.
 * Sirve para probar acciones que abrirían ventanas reales del sistema (p. ej. el Explorador). El resto de comandos pasa
 * al backend real. Recargar la página lo deshace. Devuelve `{ calls(), stop() }`; `stop()` restituye `fetch`.
 */
export async function interceptCommands(commands) {
  await page.evaluate((cmds) => {
    const realFetch = window.__realFetch ?? window.fetch.bind(window);
    window.__realFetch = realFetch;
    window.__intercepted = [];
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const m = new RegExp("ipc[.]localhost/([^?#]+)").exec(url);
      if (m && cmds.includes(decodeURIComponent(m[1]))) {
        let args = null;
        try {
          args = JSON.parse(typeof init?.body === "string" ? init.body : "null");
        } catch {
          /* cuerpo binario: no es de estos comandos */
        }
        window.__intercepted.push({ cmd: decodeURIComponent(m[1]), args });
        return Promise.resolve(new Response("null", { status: 200, headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
      }
      return realFetch(input, init);
    };
  }, commands);
  return {
    calls: () => page.evaluate(() => window.__intercepted ?? []),
    stop: () => page.evaluate(() => { if (window.__realFetch) window.fetch = window.__realFetch; }),
  };
}

/** Invoca un comando real del backend desde la ventana; devuelve `{ ok }` o `{ error }`. */
export const rawInvoke = (cmd, args) =>
  page.evaluate(
    (a) => window.__TAURI_INTERNALS__.invoke(a.cmd, a.args).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e) })),
    { cmd, args },
  );

/**
 * Cuenta las llamadas a comandos Tauri concretos SIN impedirlas (a diferencia de `interceptCommands`): sustituye `window.fetch`
 * y deja pasar todo al backend real. Guarda el comando y sus argumentos, pero de la contraseña solo si venía (`hasPassword`):
 * nunca su valor. Recargar la página lo deshace. Devuelve `{ calls(), reset() }`.
 */
export async function trackCommands(commands) {
  await page.evaluate((cmds) => {
    const realFetch = window.__realFetchTrack ?? window.fetch.bind(window);
    window.__realFetchTrack = realFetch;
    window.__tracked = [];
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const m = new RegExp("ipc[.]localhost/([^?#]+)").exec(url);
      if (m && cmds.includes(decodeURIComponent(m[1]))) {
        let args = {};
        try {
          args = JSON.parse(typeof init?.body === "string" ? init.body : "{}") ?? {};
        } catch {
          /* cuerpo binario */
        }
        const { password, ...rest } = args;
        window.__tracked.push({ cmd: decodeURIComponent(m[1]), ...rest, hasPassword: !!password, at: Date.now() });
      }
      return realFetch(input, init);
    };
  }, commands);
  return {
    calls: () => page.evaluate(() => window.__tracked ?? []),
    reset: () => page.evaluate(() => { window.__tracked = []; }),
  };
}

/** Quita el módulo de notificaciones sustituido: la app usa el plugin real y el aviso llega de verdad a Windows. Recarga la página. */
export async function useRealNotifications() {
  await page.unroute(/plugin-notification/);
  await page.reload();
  await page.getByText(/Arrastra tus PDFs o una carpeta|Drag your PDFs or a folder here/).first().waitFor();
}

/** AppUserModelID con el que Windows atribuye los avisos: el instalado usa el identificador del paquete; el binario de depuración, PowerShell. */
export const POWERSHELL_AUMID = String.raw`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`;
export const APP_AUMID = "vali.pdf.batcher";

/**
 * Avisos REALES que el servicio de notificaciones de Windows (WPN) ha recibido para un AppUserModelID: se leen de su base de datos
 * (wpndatabase.db de %LOCALAPPDATA%, en copia: Windows la mantiene abierta). Devuelve `[{ id, texts }]`, de más antiguo a más nuevo.
 * (La API `ToastNotificationHistory` no sirve aquí: devuelve vacío para apps de escritorio sin paquete.)
 */
export function toastHistory(appId) {
  const dir = path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "Windows", "Notifications");
  const copy = path.join(WORK, "wpn-copy");
  fs.mkdirSync(copy, { recursive: true });
  for (const ext of ["", "-wal", "-shm"]) {
    const src = path.join(dir, `wpndatabase.db${ext}`);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(copy, `wpndatabase.db${ext}`));
  }
  const db = new DatabaseSync(path.join(copy, "wpndatabase.db"));
  try {
    const rows = db
      .prepare("SELECT n.Id AS id, n.Payload AS payload FROM Notification n JOIN NotificationHandler h ON h.RecordId = n.HandlerId WHERE h.PrimaryId = ? AND n.Type = 'toast' ORDER BY n.Id")
      .all(appId);
    return rows.map((r) => {
      const xml = Buffer.from(r.payload).toString("utf8");
      return { id: Number(r.id), texts: [...xml.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]) };
    });
  } finally {
    db.close();
  }
}
