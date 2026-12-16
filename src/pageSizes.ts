import { api } from "./api";
import type { DocInfo, NormalizeMode, NormalizeTarget } from "./types";

/** Tamaños en puntos (vertical: ancho, alto). Espejo de las constantes del motor. */
export const A4_PT: readonly [number, number] = [595.28, 841.89];
export const LETTER_PT: readonly [number, number] = [612, 792];
/** Tolerancias de «ya cumple» (spec F §2.2): escala a menos de 0,5 % y ancho a menos de 1 pt. */
const SCALE_TOLERANCE = 0.005;
const SIZE_TOLERANCE = 1;

export type PageSize = readonly [number, number];

/** Objetivo vertical (ancho ≤ alto) para un tipo; «la primera página» usa el tamaño de esa página, normalizado a vertical. */
export function targetSize(kind: NormalizeTarget, first: PageSize | null): PageSize | null {
  if (kind === "a4") return A4_PT;
  if (kind === "letter") return LETTER_PT;
  return first ? [Math.min(first[0], first[1]), Math.max(first[0], first[1])] : null;
}

/** ¿Esta página cambiaría con la normalización? Misma regla que el motor (spec F §2.2 y correcciones del spike). */
export function pageChanges(page: PageSize, target: PageSize, mode: NormalizeMode, keepOrientation: boolean): boolean {
  const landscape = page[0] > page[1];
  // «Forzar vertical» gira las apaisadas: siempre cambian.
  if (landscape && !keepOrientation) return true;
  const [tw, th] = landscape ? [target[1], target[0]] : target;
  const [vw, vh] = page;
  const ratios = [tw / vw, th / vh];
  const s = mode === "fit" ? Math.min(...ratios) : Math.max(...ratios);
  return !(Math.abs(s - 1) < SCALE_TOLERANCE && Math.abs(vw - tw) < SIZE_TOLERANCE);
}

/** Páginas que cambiarían y total, a partir de los tamaños de cada documento (en el orden en que se unen). */
export function countChanges(sizes: readonly (readonly PageSize[])[], kind: NormalizeTarget, mode: NormalizeMode, keepOrientation: boolean): { count: number; total: number } {
  const total = sizes.reduce((n, d) => n + d.length, 0);
  const target = targetSize(kind, sizes.find((d) => d.length > 0)?.[0] ?? null);
  if (!target) return { count: 0, total };
  const count = sizes.reduce((n, d) => n + d.filter((p) => pageChanges(p, target, mode, keepOrientation)).length, 0);
  return { count, total };
}

/** Documentos que se unen de verdad (sanos), una sola vez por archivo: las piezas del modo dividir comparten el original. */
export function mergeableDocs(docs: readonly DocInfo[]): DocInfo[] {
  const seen = new Set<string>();
  return docs.filter((d) => d.status === "ok" && !seen.has(d.path) && seen.add(d.path));
}

/** Caché en memoria por (ruta, peso, fecha): si el archivo cambia, la clave cambia. Guarda la promesa para no repetir llamadas en vuelo. */
const cache = new Map<string, Promise<PageSize[]>>();
export const sizesKey = (d: Pick<DocInfo, "path" | "size" | "modified">): string => `${d.path}|${d.size}|${d.modified}`;
export const clearSizeCache = (): void => cache.clear();

/** Tamaños de página de un documento (con caché). Un fallo no se guarda: se podrá reintentar. */
export function pageSizesOf(d: DocInfo, password?: string): Promise<PageSize[]> {
  const key = sizesKey(d);
  const hit = cache.get(key);
  if (hit) return hit;
  const job = api.pageSizes(d.path, password);
  cache.set(key, job);
  job.catch(() => cache.delete(key));
  return job;
}

/** Quita de los tamaños de un documento las páginas que se omiten (en blanco; desde 1). */
export const withoutOmitted = (sizes: readonly PageSize[], omit: readonly number[] | undefined): PageSize[] => {
  const gone = new Set(omit ?? []);
  return gone.size === 0 ? [...sizes] : sizes.filter((_, i) => !gone.has(i + 1));
};
