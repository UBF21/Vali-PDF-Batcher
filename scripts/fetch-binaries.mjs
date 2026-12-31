// Descarga PDFium y qpdf (versiones fijadas, con suma SHA-256) y los deja donde Tauri los espera.
// Uso: node scripts/fetch-binaries.mjs [--force]
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");

export const PINS = {
  pdfium: {
    url: "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium%2F8193/pdfium-win-x64.tgz",
    sha256: "7af887b8d1644395b5b2f536c67e58c8901e6cd5d3ae78b6d1aa94e6cb92017f",
  },
  qpdf: {
    url: "https://github.com/qpdf/qpdf/releases/download/v12.4.3/qpdf-12.4.3-msvc64.zip",
    sha256: "ca71e0cf021ba87613d791ac4c5ce735c10b6e21aee3ed1dae40a87f48cb7e30",
  },
};

export const QPDF_BIN = "src-tauri/binaries/qpdf-x86_64-pc-windows-msvc.exe";
const QPDF_DLLS = ["concrt140", "msvcp140", "msvcp140_1", "msvcp140_2", "msvcp140_atomic_wait", "msvcp140_codecvt_ids", "qpdf30", "vcruntime140", "vcruntime140_1"];

/** Lo que debe existir al terminar: [origen dentro del archivo, destino relativo a la raíz]. */
export function plan() {
  const qpdfDir = "qpdf-12.4.3-msvc64/bin/";
  return {
    pdfium: [["bin/pdfium.dll", "src-tauri/resources/pdfium.dll"]],
    qpdf: [[`${qpdfDir}qpdf.exe`, QPDF_BIN], ...QPDF_DLLS.map((d) => [`${qpdfDir}${d}.dll`, `src-tauri/binaries/${d}.dll`])],
  };
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function missing(root = ROOT) {
  return Object.values(plan()).flat().map(([, to]) => to).filter((to) => !existsSync(join(root, to)));
}

async function download(pin, name, dir) {
  const res = await fetch(pin.url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} al descargar ${pin.url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== pin.sha256) throw new Error(`${name}: la suma SHA-256 no coincide (esperada ${pin.sha256}, obtenida ${got}); no se usa el archivo.`);
  const file = join(dir, name.concat(pin.url.endsWith(".zip") ? ".zip" : ".tgz"));
  writeFileSync(file, bytes);
  return file;
}

function extract(file, dir) {
  // En Windows se usa el bsdtar del sistema: el tar de Git Bash no lee .zip.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", file, "-C", dir]);
}

export async function fetchAll({ force = false, root = ROOT } = {}) {
  const todo = Object.entries(plan()).filter(([, items]) => force || items.some(([, to]) => !existsSync(join(root, to))));
  if (todo.length === 0) return [];
  const tmp = mkdtempSync(join(tmpdir(), "vali-bin-"));
  try {
    for (const [name, items] of todo) {
      const dir = join(tmp, name);
      mkdirSync(dir);
      extract(await download(PINS[name], name, dir), dir);
      for (const [from, to] of items) {
        mkdirSync(join(root, to, ".."), { recursive: true });
        copyFileSync(join(dir, from), join(root, to));
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return todo.map(([name]) => name);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const done = await fetchAll({ force: process.argv.includes("--force") });
  process.stdout.write((done.length ? `Listo: ${done.join(", ")}.` : "Ya estaban todos los binarios.") + "\n");
}
