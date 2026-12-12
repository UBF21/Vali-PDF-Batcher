import { LAYOUT_OPTIONS, ORDER_OPTIONS } from "./labels";
import type { OriginalsMode, RuleSection, Settings } from "./types";

/** Resúmenes de una línea de cada sección del panel de reglas, para mostrarlos cuando está plegada. */

export function limitsSummary(s: Settings): string {
  const pages = s.maxPages != null ? `${s.maxPages} págs` : "sin límite de págs";
  if (s.maxBytes == null) return `${pages} · sin límite de peso`;
  const slack = s.slackPercent > 0 ? ` (+${s.slackPercent} %)` : "";
  // Solo se nombra cuando está apagado: lo normal (re-cortar) no ocupa espacio.
  const recut = s.recutByWeight ? "" : " · sin re-corte";
  return `${pages} · ${Math.round(s.maxBytes / 1048576)} MB${slack}${recut}`;
}

export function orderSummary(s: Settings): string {
  const label = ORDER_OPTIONS.find(([v]) => v === s.order)?.[1].split(" (")[0] ?? s.order;
  return `${label}${s.descending ? " ↓" : ""} · ${s.checkDuplicates ? "verifica duplicados" : "sin verificar duplicados"}`;
}

const ORIGINALS_TEXT: Record<OriginalsMode, string> = { keep: "originales intactos", copy: "originales copiados", move: "originales movidos" };

export function outputSummary(s: Settings): string {
  const layout = (LAYOUT_OPTIONS.find(([v]) => v === s.layout)?.[1] ?? s.layout).replace("Todos en una", "una").replace("Subcarpeta", "subcarpeta");
  // El destino no se repite aquí: vive en la barra de destino.
  return `${layout} · ${s.template.trim() || "sin nombre"} · ${ORIGINALS_TEXT[s.originals]}`;
}

export function extrasSummary(s: Settings): string {
  const on = [s.bookmarks && "marcadores", s.indexSheet && "hoja índice", s.lotMetadata && "metadatos", s.summary && "resumen"].filter(Boolean);
  return on.length > 0 ? on.join(", ") : "ninguno activado";
}

const SUMMARIES: Record<RuleSection, (s: Settings) => string> = { limits: limitsSummary, order: orderSummary, output: outputSummary, extras: extrasSummary };
export const summaryOf = (id: RuleSection, s: Settings): string => SUMMARIES[id](s);
