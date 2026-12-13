import es from "../locales/es.json";
import en from "../locales/en.json";
import esDocs from "../locales/es.docs.json";
import enDocs from "../locales/en.docs.json";
import { flatten, type Tree } from "./guard/catalog";

/** Textos del catálogo español (sin variables) que NO son iguales en inglés: si aparecen en una pantalla en inglés, quedó algo sin traducir. */
export function spanishOnlyTexts(prefixes?: readonly string[]): string[] {
  const a = { ...flatten(es as Tree), ...flatten(esDocs as Tree) };
  const b = { ...flatten(en as Tree), ...flatten(enDocs as Tree) };
  return Object.keys(a)
    .filter((k) => !k.startsWith("engine.raw") && (!prefixes || prefixes.some((p) => k === p || k.startsWith(`${p}.`))))
    .filter((k) => a[k] !== b[k] && !a[k]!.includes("{{") && a[k]!.trim().length >= 4)
    .map((k) => a[k]!.trim())
    .filter((s, i, all) => all.indexOf(s) === i);
}

/** Todo el texto visible de un nodo: contenido, `aria-label`, `title`, `placeholder` y `alt`. */
export function visibleText(root: ParentNode = document.body): string {
  const attrs = [...root.querySelectorAll("[aria-label],[title],[placeholder],[alt]")].flatMap((el) => ["aria-label", "title", "placeholder", "alt"].map((n) => el.getAttribute(n) ?? ""));
  return [(root as HTMLElement).textContent ?? "", ...attrs].join("\n");
}

/** Textos en español (del catálogo) que siguen apareciendo en el nodo; vacío = la pantalla está entera en inglés. */
export function spanishResidue(root: ParentNode = document.body, prefixes?: readonly string[]): string[] {
  const text = visibleText(root);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return spanishOnlyTexts(prefixes).filter((s) => new RegExp(`(?<![\\p{L}_])${escape(s)}(?![\\p{L}_])`, "u").test(text));
}
