import { currentLocale } from "./i18n";
import { formatWhenFor } from "./i18n/format";
import { formatDuration, formatPages } from "./format";
import type { HistoryEntry, Outcome } from "./history";
import type { LotStatus } from "./types";

export const OUTCOME_LABEL: Record<Outcome, string> = { ok: "Correcta", warnings: "Con avisos", failed: "Fallida", cancelled: "Cancelada" };

const LOT_STATUS: Record<LotStatus, string> = { sealed: "Sellado", skipped: "Omitido", failed: "Falló" };
export const lotStatusLabel = (s: LotStatus): string => LOT_STATUS[s];

export const durationLabel = (ms: number): string => formatDuration(ms);

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** «2 lotes · 4 documentos · 20 págs». */
export const entryLine = (e: HistoryEntry): string =>
  [plural(e.totals.lots, "lote", "lotes"), plural(e.totals.docs, "documento", "documentos"), formatPages(e.totals.pages)].join(" · ");

/** Perfil con el que se ejecutó; «modificado» si las reglas ya no coincidían con las del perfil. */
export function profileLabel(e: HistoryEntry): string {
  if (!e.profile.name) return "Reglas manuales";
  return e.profile.modified ? `${e.profile.name} (modificado)` : e.profile.name;
}

/** Fecha y hora locales de una ejecución (milisegundos Unix). */
export const whenLabel = (ms: number): string => formatWhenFor(currentLocale(), ms);
