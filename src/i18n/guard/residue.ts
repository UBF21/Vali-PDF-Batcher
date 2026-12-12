// Detector de español residual en el DOM renderizado (para las pruebas «cada pantalla sale completa en inglés»).
// Recorre el texto visible y los atributos de accesibilidad y busca (1) textos del catálogo `es` que no existen igual en `en`
// y (2) cadenas que «parecen español» (acentos, «», ¿¡ o palabras vacías españolas) fuera de la lista de permitidos.
import { flatten, type Tree } from "./catalog";
import { looksSpanish } from "./literals";
import en from "../../locales/en.json";
import es from "../../locales/es.json";

const ATTRS = ["aria-label", "title", "placeholder", "alt", "aria-description", "aria-valuetext"] as const;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Template {
  key: string;
  re: RegExp;
}

/** Plantillas del catálogo español cuyo texto NO es igual en inglés (un resto de español las delata). */
function spanishTemplates(): Template[] {
  const esFlat = flatten(es as Tree);
  const enFlat = flatten(en as Tree);
  const out: Template[] = [];
  for (const [key, value] of Object.entries(esFlat)) {
    if (key.startsWith("engine.raw") || value === enFlat[key]) continue;
    const plain = value.replace(/\{\{[^}]+\}\}/g, "").trim();
    if (plain.length < 4) continue;
    const parts = value.split(/\{\{[^}]+\}\}/g).map(escape);
    out.push({ key, re: new RegExp(`^${parts.join(".{0,80}?")}$`) });
  }
  return out;
}

let cached: Template[] | null = null;

export interface Residue {
  text: string;
  where: string;
  reason: string;
}

/** Textos y atributos visibles (hojas de texto de cada elemento) de un contenedor. */
export function visibleStrings(root: ParentNode): { text: string; where: string }[] {
  const out: { text: string; where: string }[] = [];
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE"].includes(el.tagName)) continue;
    const text = (n.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) out.push({ text, where: `<${el.tagName.toLowerCase()}>` });
  }
  (root as Element).querySelectorAll?.("*").forEach((el) => {
    for (const a of ATTRS) {
      const v = el.getAttribute(a)?.trim();
      if (v) out.push({ text: v, where: `<${el.tagName.toLowerCase()} ${a}>` });
    }
  });
  return out;
}

/**
 * Español que quedó en pantalla. `allow` son textos o expresiones que SÍ pueden aparecer (nombres de archivos de ejemplo,
 * endónimos «Español», contenido de datos del usuario…).
 */
export function findSpanishResidue(root: ParentNode, allow: (string | RegExp)[] = []): Residue[] {
  cached ??= spanishTemplates();
  const allowed = (t: string) => allow.some((a) => (typeof a === "string" ? t.includes(a) : a.test(t)));
  const found: Residue[] = [];
  for (const { text, where } of visibleStrings(root)) {
    if (allowed(text) || text === "Español") continue;
    const tpl = cached.find((c) => c.re.test(text));
    if (tpl) found.push({ text, where, reason: `catálogo es (${tpl.key})` });
    else if (looksSpanish(text)) found.push({ text, where, reason: "parece español" });
  }
  return found;
}

/** Texto visible y atributos de accesibilidad de un contenedor, para comprobar que sí hay inglés. */
export const allText = (root: ParentNode): string => visibleStrings(root).map((s) => s.text).join("\n");
