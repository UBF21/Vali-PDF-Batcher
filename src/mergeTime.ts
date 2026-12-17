import type { DocInfo, Plan } from "./types";

/** Spec §13 «Documento enorme (> 500 págs o > 500 MB): permitido; advertencia de tiempo». */
export const HUGE_PAGES = 500;
export const HUGE_BYTES = 500 * 1024 * 1024;
/**
 * Sin documentos enormes se avisa igualmente si la unión estimada llega a un minuto: con la calibración de `merge_time.rs` eso son,
 * por ejemplo, unas 7 000 facturas reales de una página o unos 2 GB de escaneos.
 */
export const LONG_SECONDS = 60;

export interface TimeNotice {
  /** Segundos estimados de la unión (los calcula el motor: `PlanStats.estSeconds`). */
  seconds: number;
  /** Documentos enormes del plan (un documento dividido en piezas cuenta una vez, por su tamaño original). */
  huge: number;
}

/** Enorme por sus páginas o su peso ORIGINALES (una pieza del modo dividir mira el archivo del que sale). */
export function isHuge(d: DocInfo): boolean {
  const pages = d.piece?.originalPages ?? d.pages ?? 0;
  const bytes = d.piece?.originalSize ?? d.size;
  return pages > HUGE_PAGES || bytes > HUGE_BYTES;
}

/** Aviso de tiempo previo a unir sobre los documentos que van a algún lote; null si el trabajo no es grande. */
export function timeNotice(plan: Plan, docs: readonly (DocInfo | undefined)[]): TimeNotice | null {
  const huge = new Set<string>();
  for (const lot of plan.lots) {
    for (const i of lot.docs) {
      const d = docs[i];
      if (d && isHuge(d)) huge.add(d.path);
    }
  }
  const seconds = plan.stats.estSeconds ?? 0;
  if (huge.size === 0 && seconds < LONG_SECONDS) return null;
  return { seconds, huge: huge.size };
}
