// Guarda anti-regresion: la interfaz solo usa componentes de src/components/ui (shadcn) e iconos de lucide-react.
// Este modulo es puro (texto -> hallazgos); la prueba nativeGuard.spec.ts lo aplica a todo src/**/*.tsx.

export type Finding = { rule: string; line: number; text: string };

/** Etiquetas de shadcn que pasan `title` al DOM tal cual (un `title` en ellas es el tooltip nativo del navegador). */
const DOM_PASSTHROUGH = new Set([
  "Button", "Badge", "SelectTrigger", "SelectItem", "SelectValue", "Checkbox", "Switch", "Input", "Textarea", "Toggle", "ToggleGroupItem",
  "TabsTrigger", "DropdownMenuItem", "ContextMenuItem", "Label", "Kbd", "Skeleton", "Separator", "Progress", "ScrollArea",
]);

/** Controles y elementos nativos que no deben escribirse a mano (`<form>`, `<img>` de miniaturas y `<svg>` quedan fuera: ver nativeGuard.spec.ts). */
const NATIVE_TAGS = ["button", "input", "select", "textarea", "label", "dialog", "details", "summary", "progress", "table", "datalist", "meter", "output"];

/** Glifos de texto usados como icono (el punto medio y los puntos suspensivos son tipografia, no iconos). */
const ICON_GLYPHS = /[✓✔✗✘×✕✖•▸▾▴▶◀▲▼★☆⚠ℹ➜→←↑↓›‹]|[\u{1F300}-\u{1FAFF}☀-➿]/u;

/** Sustituye comentarios por espacios (conserva posiciones y saltos de linea). */
export function stripComments(src: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[\s;,{(])\/\/.*$/gm, (m, p) => p + blank(m.slice(p.length)));
}

const lineOf = (src: string, index: number) => src.slice(0, index).split("\n").length;

/** Etiqueta JSX abierta mas cercana antes de `index` (ignora genericos como `useState<T>`). */
function enclosingTag(src: string, index: number): string | null {
  const before = src.slice(0, index);
  const all = [...before.matchAll(/(?<![\w$)\]])<([A-Za-z][\w.]*)(?=[\s/>])/g)];
  return all.length ? (all[all.length - 1]![1] as string) : null;
}

/** Hallazgos de un archivo .tsx. */
export function scanSource(source: string): Finding[] {
  const src = stripComments(source);
  const out: Finding[] = [];
  const add = (rule: string, index: number, len = 40) => out.push({ rule, line: lineOf(src, index), text: src.slice(index, index + len).split("\n")[0]!.trim() });

  for (const tag of NATIVE_TAGS) {
    for (const m of src.matchAll(new RegExp(`<${tag}(?=[\\s/>])`, "g"))) add(`native <${tag}>`, m.index!);
  }
  for (const m of src.matchAll(/role\s*=\s*["']progressbar["']/g)) add("hand-made role=progressbar", m.index!);
  for (const m of src.matchAll(/\bcontentEditable\b/g)) add("contentEditable", m.index!);
  for (const m of src.matchAll(/\bwindow\.(confirm|alert|prompt)\s*\(/g)) add(`window.${m[1]}`, m.index!);
  for (const m of src.matchAll(/(?<![\w.$])(confirm|alert|prompt)\s*\(/g)) {
    // `confirm()` local (p. ej. una funcion propia) no es el del navegador salvo que no este declarada en el archivo.
    if (!new RegExp(`(function\\s+${m[1]}\\b|const\\s+${m[1]}\\b|let\\s+${m[1]}\\b|\\b${m[1]}\\s*[:,}]|\\{[^}]*\\b${m[1]}\\b[^}]*\\}\\s*=)`).test(src)) add(`${m[1]}()`, m.index!);
  }
  for (const m of src.matchAll(/\btitle\s*=\s*(?=[{"'`])/g)) {
    const tag = enclosingTag(src, m.index!);
    if (tag && (/^[a-z]/.test(tag) || DOM_PASSTHROUGH.has(tag))) add(`native tooltip title= on <${tag}>`, m.index!);
  }
  // `<a>` con aspecto de boton y div/span con onClick que hacen de boton.
  for (const m of src.matchAll(/<a(?=[\s>])/g)) add("native <a>", m.index!);
  for (const m of src.matchAll(/<(div|span|li|p|section|i|b)\b[^<>]*\bonClick\s*=/g)) add(`<${m[1]} onClick> as button`, m.index!);
  src.split("\n").forEach((l, i) => {
    if (ICON_GLYPHS.test(l)) out.push({ rule: "text glyph as icon", line: i + 1, text: l.trim().slice(0, 40) });
  });
  return out;
}
