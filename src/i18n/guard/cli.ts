// `pnpm i18n:check`  → corre los guardias de i18n (vitest).
// `pnpm i18n:baseline` → fija el tope de literales por archivo (solo puede BAJAR; un archivo nuevo o que sube se rechaza).
// `pnpm i18n:report` → lista las claves de inglés idénticas al español (¿sin traducir?) y los literales pendientes por archivo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareBaseline, literalCounts } from "./literals.ts";
import { flatten, type Tree } from "./catalog.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, "..", "..");
const baselineFile = path.join(here, "i18n-baseline.json");
const read = (f: string): Tree => JSON.parse(fs.readFileSync(path.join(srcDir, "locales", f), "utf8")) as Tree;

const mode = process.argv[2] ?? "report";
const counts = literalCounts(srcDir);

if (mode === "baseline") {
  const previous: Record<string, number> = fs.existsSync(baselineFile) ? (JSON.parse(fs.readFileSync(baselineFile, "utf8")) as Record<string, number>) : {};
  const first = Object.keys(previous).length === 0;
  const { grew } = compareBaseline(counts, previous);
  if (!first && grew.length > 0) {
    console.error(`Hay literales nuevos en español (use t()):\n  ${grew.join("\n  ")}`);
    process.exit(1);
  }
  fs.writeFileSync(baselineFile, `${JSON.stringify(counts, null, 2)}\n`);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`Baseline escrito: ${Object.keys(counts).length} archivos, ${total} líneas con literales.`);
} else {
  const both = (code: string): Record<string, string> => ({ ...flatten(read(`${code}.json`)), ...flatten(read(`${code}.docs.json`)) });
  const es = both("es");
  const en = both("en");
  const same = Object.keys(es).filter((k) => !k.startsWith("engine.raw") && es[k] === en[k]);
  console.log(`Claves iguales en inglés y español (${same.length}):\n  ${same.join("\n  ") || "(ninguna)"}`);
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  console.log(`\nLiterales pendientes de migrar (${rows.reduce((n, r) => n + r[1], 0)} líneas en ${rows.length} archivos):`);
  for (const [f, n] of rows) console.log(`  ${String(n).padStart(4)}  ${f}`);
}
