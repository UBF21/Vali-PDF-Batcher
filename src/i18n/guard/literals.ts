// Ratchet de literales en español incrustados en el código de la interfaz (heurístico, a propósito conservador).
// Cada archivo tiene un tope en `i18n-baseline.json`: un literal nuevo lo supera (falla) y migrar uno lo baja (hay que
// bajar el baseline con `pnpm i18n:baseline`), así que el recuento solo puede decrecer. Objetivo final: baseline vacío.
import fs from "node:fs";
import path from "node:path";

const STOPWORDS = new Set("de la el los las que para con sin por una un se no es en al del su y o lo le".split(" "));
const ACCENTS = /[áéíóúñÁÉÍÓÚÑ¿¡«»]/;
const NEWLINE = /\r?\n/;

/** ¿El texto parece español? Acentos, «», ¿¡ o al menos dos palabras vacías españolas. */
export function looksSpanish(text: string): boolean {
  if (ACCENTS.test(text)) return true;
  const words = text.toLowerCase().match(/[a-záéíóúñ]+/g) ?? [];
  return words.filter((w) => STOPWORDS.has(w)).length >= 2;
}

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /(^|[\s;,{(])\/\/.*$/gm;
const NON_NEWLINE = /[^\n]/g;

/** Quita comentarios de bloque y de línea (aproximado: un `//` pegado a otro carácter, como en una URL, se respeta). */
function stripComments(source: string): string {
  return source.replace(BLOCK_COMMENT, (m) => m.replace(NON_NEWLINE, " ")).replace(LINE_COMMENT, "$1");
}

const STRING = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\\n]|\\.)*)`/g;
const IGNORED_ATTR = /\b(className|data-[\w-]+|href|src|id|key|type|role|variant|size|side|align|htmlFor|name|value|style|slot)\s*=\s*$/;
const AFTER_FROM = /\bfrom\s*$/;
const AFTER_IMPORT = /\bimport\(\s*$/;
const PATH_LIKE = /^[./@#\w-]+$/;

const textOf = (m: RegExpMatchArray): string => m.slice(1).find((g) => g !== undefined) ?? "";

/** ¿Esta cadena (con lo que la precede en la línea) es un literal de interfaz en español? */
function isSpanishLiteral(text: string, before: string): boolean {
  if ([IGNORED_ATTR, AFTER_FROM, AFTER_IMPORT].some((re) => re.test(before))) return false;
  if (PATH_LIKE.test(text) && !ACCENTS.test(text)) return false;
  return looksSpanish(text);
}

/** ¿Alguna cadena entre comillas de la línea parece español (y no es un atributo técnico, una ruta o un import)? */
function stringHit(line: string): boolean {
  return [...line.matchAll(STRING)].some((m) => isSpanishLiteral(textOf(m), line.slice(0, m.index)));
}

const CODE_START = /^(case|return|const|let|if|else|type|interface|export|import)\b/;
const BARE_TEXT = /^[^<>{}=;()[\]]+$/;

/** ¿La línea tiene texto JSX en español (entre etiquetas o en una línea suelta)? */
function jsxHit(line: string): boolean {
  const noStrings = line.replace(STRING, "");
  if ([...noStrings.matchAll(/>([^<>{}=]+)</g)].some((m) => looksSpanish(m[1] as string))) return true;
  const trimmed = line.trim();
  return BARE_TEXT.test(trimmed) && !CODE_START.test(trimmed) && looksSpanish(trimmed);
}

const SKIPPED_LINE = /^(import|export \* from|export \{[^}]*\} from)\b/;

/** Líneas con algún literal en español (cadenas entre comillas o texto JSX), sin contar `// i18n-ignore`. */
export function scanLiterals(source: string): number {
  const raw = source.split(NEWLINE);
  const clean = stripComments(source).split(NEWLINE);
  return clean.filter((line, i) => {
    const trimmed = line.trim();
    if (/i18n-ignore/.test(raw[i] ?? "") || trimmed === "" || SKIPPED_LINE.test(trimmed)) return false;
    return stringHit(line) || jsxHit(line);
  }).length;
}

/** Archivos de interfaz que cuentan para el ratchet (no pruebas, no datos de demostración, no la ayuda, no los guardias). */
export function isCounted(rel: string): boolean {
  if (!/\.(ts|tsx)$/.test(rel) || /\.(spec|d)\.(ts|tsx)$/.test(rel)) return false;
  if (rel.startsWith("components/ui/") || rel.startsWith("i18n/")) return false;
  return !/^(devDemo|docsContent|ioMock|testUi|test-setup)/.test(path.basename(rel));
}

function walk(dir: string, base: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
}

/** Todos los archivos de `src` (rutas relativas con `/`). */
export function listSources(srcDir: string): string[] {
  const out: string[] = [];
  walk(srcDir, srcDir, out);
  return out.sort();
}

/** `{ "BatchView.tsx": 28, … }` solo con los archivos que tienen al menos un literal. */
export function literalCounts(srcDir: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const rel of listSources(srcDir).filter(isCounted)) {
    const n = scanLiterals(fs.readFileSync(path.join(srcDir, rel), "utf8"));
    if (n > 0) out[rel] = n;
  }
  return out;
}

/** Diferencias contra el baseline: archivos que subieron o son nuevos (`grew`) y archivos que bajaron (`shrank`). */
export function compareBaseline(now: Record<string, number>, baseline: Record<string, number>): { grew: string[]; shrank: string[] } {
  const files = new Set([...Object.keys(now), ...Object.keys(baseline)]);
  const grew: string[] = [];
  const shrank: string[] = [];
  for (const f of [...files].sort()) {
    const a = now[f] ?? 0;
    const b = baseline[f] ?? 0;
    if (a > b) grew.push(`${f}: ${b} → ${a}`);
    else if (a < b) shrank.push(`${f}: ${b} → ${a}`);
  }
  return { grew, shrank };
}
