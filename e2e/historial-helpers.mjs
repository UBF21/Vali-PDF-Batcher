// Ayudas compartidas por historial*.e2e.mjs (no es una prueba: no termina en .e2e.mjs).
import fs from "node:fs";
import path from "node:path";
import { APPDATA, DEST, page, resetApp, waitFor, writeStore } from "./harness.mjs";

export const storeFile = (name) => path.join(APPDATA, `${name}.json`);
export const readStore = (name) => JSON.parse(fs.readFileSync(storeFile(name), "utf8"));
export const heading = (name) => page.getByRole("heading", { level: 1, name });
export const items = () => page.getByRole("list", { name: "Ejecuciones" }).getByRole("listitem");
export const detail = () => page.getByRole("region", { name: "Detalle de la ejecución" });
export const limitSelect = () => page.getByRole("combobox", { name: "Ejecuciones que se conservan" });

export async function go(n, title) {
  await page.keyboard.press(`Control+${n}`);
  await heading(title).waitFor();
}

/** Espera a que history.json tenga `n` entradas y lo devuelve. */
export async function savedHistory(n) {
  await waitFor(() => {
    try {
      return readStore("history").entries.length === n;
    } catch {
      return false;
    }
  }, `history.json con ${n} entradas`);
  return readStore("history");
}

/** Una entrada de historial válida para sembrar el almacén (más reciente cuanto menor es `i`). */
export const seedEntry = (i, over = {}) => ({
  id: `seed-${i}`,
  startedAt: 1_800_000_000_000 - i * 3_600_000,
  durationMs: 4000 + i,
  profile: { id: "default", name: "Predeterminado", modified: false },
  rules: {},
  destination: DEST,
  outcome: "ok",
  totals: { lots: 1, sealed: 1, failed: 0, skipped: 0, docs: 2, pages: 10 },
  lots: [{ n: 1, file: path.join(DEST, `Sembrado_${i}.pdf`), pages: 10, bytes: 1000, status: "sealed", error: null, warning: null, docs: 2 }],
  pending: [],
  reports: [],
  originals: null,
  note: null,
  ...over,
});

/** Reinicia la app y siembra el historial; la app lo lee al recargar. */
export async function seed(entries, limit = 200) {
  await resetApp();
  writeStore("history", { schemaVersion: 1, limit, entries });
  await page.reload();
  await page.getByText("Arrastra tus PDFs o una carpeta").waitFor();
}

/** Todo archivo de APPDATA (recursivo) como búfer. */
export function appdataFiles(dir = APPDATA) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? appdataFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}


/** Espera a que la lista muestre exactamente `n` ejecuciones. */
export async function shown(n) {
  await waitFor(async () => (await items().count()) === n, `${n} ejecuciones en la lista`);
}
