import i18next from "i18next";
import { currentLocale } from "./i18n";
import { formatWhenFor } from "./i18n/format";
import { formatDuration, formatPages } from "./format";
import type { HistoryEntry, Outcome } from "./history";
import type { LotStatus } from "./types";

/** Etiqueta de un resultado en el idioma ACTIVO (se evalúa al leerla, nunca al cargar el módulo). */
export const outcomeLabel = (o: Outcome): string => i18next.t(`history.outcome.${o}`);

export const OUTCOME_LABEL: Record<Outcome, string> = {
  get ok() {
    return outcomeLabel("ok");
  },
  get warnings() {
    return outcomeLabel("warnings");
  },
  get failed() {
    return outcomeLabel("failed");
  },
  get cancelled() {
    return outcomeLabel("cancelled");
  },
};

export const lotStatusLabel = (s: LotStatus): string => i18next.t(`history.lotStatus.${s}`);

export const durationLabel = (ms: number): string => formatDuration(ms);

/** «2 lotes · 4 documentos · 20 págs». */
export const entryLine = (e: HistoryEntry): string =>
  [i18next.t("history.lots", { count: e.totals.lots }), i18next.t("history.docs", { count: e.totals.docs }), formatPages(e.totals.pages)].join(" · ");

function profileName(e: HistoryEntry): string {
  if (!e.profile.name) return i18next.t("history.manualRules");
  // El perfil de fábrica se guardó con el nombre del idioma de entonces: se muestra en el idioma actual.
  const name = e.profile.id === "default" ? i18next.t("profiles.default") : e.profile.name;
  return e.profile.modified ? i18next.t("history.modifiedProfile", { name }) : name;
}

/** Perfil con el que se ejecutó; «modificado» si las reglas ya no coincidían con las del perfil; «Automática» si la lanzó la vigilancia. */
export function profileLabel(e: HistoryEntry): string {
  const name = profileName(e);
  return e.auto ? `${name} · ${i18next.t("history.auto")}` : name;
}

/** Fecha y hora locales de una ejecución (milisegundos Unix). */
export const whenLabel = (ms: number): string => formatWhenFor(currentLocale(), ms);
