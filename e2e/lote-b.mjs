// Utilidades compartidas por los e2e del lote B (originales, marcadores y reporte): facturas REALES del corpus
// copiadas a carpetas propias (el corpus no se toca) y variantes reales (protegida con clave, descarga cortada).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { corpusPdfs, DEST, drop, joinButton, listDir, page, qpdf, resetApp, TEST_PASSWORD, waitFor, WORK } from "./harness.mjs";

export const corpus = corpusPdfs();
export const PROCESADOS = path.join(DEST, "Procesados");

export const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
export const heading = (name) => page.getByRole("heading", { name });
export const stem = (f) => path.basename(f, path.extname(f));

let seq = 0;
/** Copia las facturas reales indicadas (índices del corpus) a una carpeta propia y devuelve las rutas. */
export function copies(indices, name = (src) => path.basename(src)) {
  const dir = path.join(WORK, `orig-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  return indices.map((i) => {
    const target = path.join(dir, name(corpus[i], i));
    fs.copyFileSync(corpus[i], target);
    return target;
  });
}

/** Variante real: una protegida con clave y una descarga cortada, a partir de facturas reales. */
export function variants() {
  const dir = path.join(WORK, `variantes-${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const plain = path.join(dir, "tmp.pdf");
  fs.copyFileSync(corpus[4], plain);
  const locked = path.join(dir, "factura_protegida.pdf");
  qpdf("--encrypt", TEST_PASSWORD, TEST_PASSWORD, "256", "--", plain, locked);
  fs.rmSync(plain);
  const broken = path.join(dir, "factura_cortada.pdf");
  fs.copyFileSync(corpus[5], broken);
  fs.writeFileSync(broken, fs.readFileSync(broken).subarray(0, 12000));
  return { locked, broken };
}

export async function load(files, settings = {}) {
  await resetApp(settings);
  await drop(files);
  for (const f of files) await page.getByText(path.basename(f), { exact: true }).first().waitFor();
  await waitFor(async () => (await joinButton().isEnabled()) === true, "el botón Unir queda habilitado");
}

export async function runAndWait() {
  await joinButton().click();
  await page.getByRole("button", { name: "Nuevo lote" }).waitFor({ timeout: 120000 });
}

export const lotFiles = () => listDir(DEST).filter((f) => f.endsWith(".pdf"));

/** Marcadores de primer nivel según qpdf: [{ title, page }]. */
export function outline(file) {
  const json = JSON.parse(qpdf("--json=2", "--json-key=outlines", file));
  return json.outlines.map((o) => ({ title: o.title, page: o.destpageposfrom1 }));
}

/** CSV del reporte (UTF-8 con BOM, «;» y comillas) a filas de celdas. */
export function parseCsv(file) {
  const raw = fs.readFileSync(file, "utf8");
  assert.equal(raw.charCodeAt(0), 0xfeff, "el CSV lleva BOM para Excel");
  return raw
    .slice(1)
    .split("\r\n")
    .filter((l) => l.length > 0)
    .map((l) => Array.from(l.matchAll(/"((?:[^"]|"")*)"(?:;|$)/g), (m) => m[1].replace(/""/g, '"')));
}


/**
 * Otro programa tiene el archivo abierto SIN permitir borrarlo (lectura compartida): se puede leer y copiar, pero no
 * retirar. Un PowerShell real lo sostiene hasta `release()`. Con `share = "None"` ni siquiera se puede leer (como un editor que lo
 * bloquea en exclusiva): qpdf no lo abre y el lote falla con «en uso por otro programa».
 */
export async function holdOpen(file, share = "Read") {
  const marker = path.join(WORK, `bloqueado-${++seq}.listo`);
  const quote = (p) => `'${p.replace(/'/g, "''")}'`;
  const script = `$f=[IO.File]::Open(${quote(file)},'Open','Read',${quote(share)});New-Item -ItemType File -Path ${quote(marker)} | Out-Null; Start-Sleep -Seconds 180`;
  const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore" });
  await waitFor(() => fs.existsSync(marker), "el archivo queda abierto por otro programa", 30000);
  return {
    release() {
      try {
        execFileSync("taskkill", ["/PID", String(ps.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        /* ya había terminado */
      }
    },
  };
}
