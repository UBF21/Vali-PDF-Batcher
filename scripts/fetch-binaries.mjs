// Descarga PDFium y qpdf (versiones fijadas, con suma SHA-256) y los deja donde Tauri los espera.
// Uso: node scripts/fetch-binaries.mjs [--force]
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const QPDF_VERSION = "12.4.3";

export const PINS = {
  pdfium: {
    url: "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium%2F8193/pdfium-win-x64.tgz",
    sha256: "7af887b8d1644395b5b2f536c67e58c8901e6cd5d3ae78b6d1aa94e6cb92017f",
  },
  qpdf: {
    url: `https://github.com/qpdf/qpdf/releases/download/v${QPDF_VERSION}/qpdf-${QPDF_VERSION}-msvc64.zip`,
    sha256: "ca71e0cf021ba87613d791ac4c5ce735c10b6e21aee3ed1dae40a87f48cb7e30",
  },
};

export const QPDF_BIN = "src-tauri/binaries/qpdf-x86_64-pc-windows-msvc.exe";
/** Qué suma tenía cada paquete cuando se instaló: así un cambio de versión fijada se nota. */
export const MARKER = "src-tauri/binaries/.fetched.json";
const QPDF_DLLS = ["concrt140", "msvcp140", "msvcp140_1", "msvcp140_2", "msvcp140_atomic_wait", "msvcp140_codecvt_ids", "qpdf30", "vcruntime140", "vcruntime140_1"];

/** Lo que debe existir al terminar: [origen dentro del archivo, destino relativo a la raíz]. */
export function plan() {
  const qpdfDir = `qpdf-${QPDF_VERSION}-msvc64/bin/`;
  return {
    pdfium: [["bin/pdfium.dll", "src-tauri/resources/pdfium.dll"]],
    qpdf: [[`${qpdfDir}qpdf.exe`, QPDF_BIN], ...QPDF_DLLS.map((d) => [`${qpdfDir}${d}.dll`, `src-tauri/binaries/${d}.dll`])],
  };
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readMarker(root) {
  try {
    return JSON.parse(readFileSync(join(root, MARKER), "utf8"));
  } catch {
    return {};
  }
}

function writeMarker(root, name) {
  const marker = { ...readMarker(root), [name]: PINS[name].sha256 };
  mkdirSync(join(root, MARKER, ".."), { recursive: true });
  writeFileSync(join(root, MARKER), JSON.stringify(marker, null, 2));
}

export function missing(root = ROOT) {
  return Object.values(plan()).flat().map(([, to]) => to).filter((to) => !existsSync(join(root, to)));
}

/** Paquetes que hay que bajar: faltan archivos, o lo instalado viene de otra versión que la fijada. */
export function outdated(root = ROOT) {
  const marker = readMarker(root);
  return Object.entries(plan())
    .filter(([name, items]) => items.some(([, to]) => !existsSync(join(root, to))) || marker[name] !== PINS[name].sha256)
    .map(([name]) => name);
}

async function download(pin, name, dir, fetchFn) {
  const res = await fetchFn(pin.url, { signal: AbortSignal.timeout(120_000) });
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

/** Copia a un temporal junto al destino y lo renombra: un fallo a medias no deja un archivo truncado. */
function place(from, to) {
  mkdirSync(join(to, ".."), { recursive: true });
  const tmp = `${to}.tmp`;
  try {
    copyFileSync(from, tmp);
    renameSync(tmp, to);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export async function fetchAll({ force = false, root = ROOT, fetchFn = fetch } = {}) {
  const names = force ? Object.keys(PINS) : outdated(root);
  if (names.length === 0) return [];
  const tmp = mkdtempSync(join(tmpdir(), "vali-bin-"));
  try {
    for (const name of names) {
      const dir = join(tmp, name);
      mkdirSync(dir);
      extract(await download(PINS[name], name, dir, fetchFn), dir);
      for (const [from, to] of plan()[name]) place(join(dir, from), join(root, to));
      writeMarker(root, name);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return names;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const done = await fetchAll({ force: process.argv.includes("--force") });
  process.stdout.write((done.length ? `Listo: ${done.join(", ")}.` : "Ya estaban todos los binarios.") + "\n");
}
