import type { BlankAction, BlankPage, DocInfo } from "../types";

/** Un resultado vale mientras el archivo y la sensibilidad sean los mismos con los que se midió. */
export const cacheKey = (d: Pick<DocInfo, "size" | "modified">, sensitivity: string): string => `${d.size}|${d.modified}|${sensitivity}`;

export const sortedUnique = (pages: number[]): number[] => [...new Set(pages)].sort((a, b) => a - b);

/** Documentos que se miden: los que abren (`ok`); un cifrado sin clave se mide cuando se desbloquea y llega como `ok`. */
export const measurable = (d: DocInfo): boolean => d.status === "ok" && (d.pages ?? 0) > 0;

/** Las páginas de un documento que se omitirían: las «en blanco» si no se revisa; si no, las que la persona dejó marcadas y siguen detectadas. */
function omitOf(pages: BlankPage[], noReview: boolean, confirmed: number[] | undefined): number[] {
  if (noReview) return pages.filter((p) => p.kind === "blank").map((p) => p.page);
  const known = new Set(pages.map((p) => p.page));
  return (confirmed ?? []).filter((n) => known.has(n));
}

export interface OmitInput {
  action: BlankAction;
  noReview: boolean;
  detected: Record<string, BlankPage[]>;
  confirmed: Record<string, number[]>;
}

/**
 * Páginas que se omiten de la unión por ruta. Con la acción distinta de «omitir» no se omite nada; con «sin revisar» solo las «en
 * blanco»; con revisión, únicamente lo confirmado en la hoja (nada se omite sin que la persona lo haya visto).
 */
export function omittedPages({ action, noReview, detected, confirmed }: OmitInput): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (action !== "omit") return out;
  for (const [path, pages] of Object.entries(detected)) {
    const mine = omitOf(pages, noReview, confirmed[path]);
    if (mine.length > 0) out[path] = sortedUnique(mine);
  }
  return out;
}

/** Páginas detectadas que NO se omiten, por ruta: lo que el reporte anota como «detectadas, no omitidas». */
export function markedPages(detected: Record<string, BlankPage[]>, omitted: Record<string, number[]>): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [path, pages] of Object.entries(detected)) {
    const gone = new Set(omitted[path] ?? []);
    const rest = pages.map((p) => p.page).filter((n) => !gone.has(n));
    if (rest.length > 0) out[path] = sortedUnique(rest);
  }
  return out;
}

/** Los documentos con sus páginas omitidas aplicadas (`omitPages`); la misma lista si no se omite nada. */
export function withOmissions(docs: DocInfo[], omitted: Record<string, number[]>): DocInfo[] {
  if (Object.keys(omitted).length === 0) return docs;
  return docs.map((d) => (omitted[d.path] ? { ...d, omitPages: omitted[d.path] } : d));
}
