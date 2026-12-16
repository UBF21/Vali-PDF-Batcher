import i18next from "i18next";
import type { RuleSection, Settings } from "./types";

/** Resúmenes de una línea de cada sección del panel de reglas, para mostrarlos cuando está plegada. */

export function limitsSummary(s: Settings): string {
  const t = i18next.t.bind(i18next);
  const pages = s.maxPages != null ? t("profiles.brief.pages", { count: s.maxPages }) : t("profiles.brief.noPageLimit");
  // Lo opcional solo se nombra cuando está encendido.
  const split = s.splitOversized ? ` · ${t("profiles.brief.split")}` : "";
  if (s.maxBytes == null) return `${pages} · ${t("profiles.brief.noWeightLimit")}${split}`;
  const slack = s.slackPercent > 0 ? ` (+${s.slackPercent} %)` : "";
  // Solo se nombra cuando está apagado: lo normal (re-cortar) no ocupa espacio.
  const recut = s.recutByWeight ? "" : ` · ${t("profiles.brief.noRecut")}`;
  return `${pages} · ${Math.round(s.maxBytes / 1048576)} MB${slack}${recut}${split}`;
}

export function orderSummary(s: Settings): string {
  const t = i18next.t.bind(i18next);
  const label = t(`profiles.summary.order_${s.order}`);
  const fill = s.fillOptimize ? ` · ${t("profiles.brief.fill", { count: s.fillLookahead })}` : "";
  return `${label}${s.descending ? " ↓" : ""} · ${t(s.checkDuplicates ? "profiles.brief.checksDupes" : "profiles.brief.noCheckDupes")}${fill}`;
}

export function outputSummary(s: Settings): string {
  const t = i18next.t.bind(i18next);
  // El destino no se repite aquí: vive en la barra de destino.
  return `${t(`profiles.brief.layout_${s.layout}`)} · ${s.template.trim() || t("profiles.brief.noName")} · ${t(`profiles.brief.originals_${s.originals}`)}`;
}

/** «A4 (ajustar)» o «A4 (ajustar, vertical)»: el tamaño de página con su modo y, si se fuerza, la orientación. */
export function sizeValue(r: Pick<Settings, "normalizeTarget" | "normalizeMode" | "normalizeKeepOrientation">): string {
  const t = i18next.t.bind(i18next);
  const mode = t(`profiles.summary.sizeMode_${r.normalizeMode}`);
  const detail = r.normalizeKeepOrientation ? mode : `${mode}, ${t("profiles.summary.sizeOrientation_portrait")}`;
  return `${t(`profiles.summary.size_${r.normalizeTarget}`)} (${detail})`;
}

export function extrasSummary(s: Settings): string {
  const t = i18next.t.bind(i18next);
  const on = [
    s.bookmarks && t("profiles.brief.bookmarks"),
    s.indexSheet && t("profiles.brief.indexSheet"),
    s.lotMetadata && t("profiles.brief.metadata"),
    s.summary && t("profiles.brief.runSummary"),
    s.blankAction !== "none" && t(`profiles.brief.blank_${s.blankAction}`),
    s.normalizeSize && t("profiles.brief.size", { value: sizeValue(s) }),
    s.encryptOutput && t("profiles.brief.encrypt"),
    s.verifyLevel !== "fast" && t(`profiles.brief.verify_${s.verifyLevel}`),
  ].filter(Boolean);
  return on.length > 0 ? on.join(", ") : t("profiles.brief.noExtras");
}

const SUMMARIES: Record<RuleSection, (s: Settings) => string> = { limits: limitsSummary, order: orderSummary, output: outputSummary, extras: extrasSummary };
export const summaryOf = (id: RuleSection, s: Settings): string => SUMMARIES[id](s);
