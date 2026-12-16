import i18next from "i18next";
import { currentLocale } from "./i18n";
import { decimalFor } from "./i18n/format";
import type { ProfileRules } from "./profiles";
import { sizeValue } from "./rulesSummary";

const yesNo = (v: boolean): string => i18next.t(v ? "profiles.summary.yes" : "profiles.summary.no");
const megabytes = (bytes: number): string => String(Math.round((bytes / 1048576) * 10) / 10).replace(".", decimalFor(currentLocale()));

/** Las reglas de un perfil como pares «etiqueta, valor» para mostrarlas, con los mismos nombres que el panel de reglas. */
export function summarizeRules(r: ProfileRules): { label: string; value: string }[] {
  const t = i18next.t.bind(i18next);
  const order = t(`profiles.summary.order_${r.order}`);
  const recut = r.recutByWeight === false ? [{ label: t("profiles.summary.recut"), value: t("profiles.summary.no") }] : [];
  const optional = [
    ...(r.splitOversized ? [{ label: t("profiles.summary.splitOversized"), value: t("profiles.summary.yes") }] : []),
    ...(r.blankAction !== "none" ? [{ label: t("profiles.summary.blank"), value: t(`profiles.summary.blank_${r.blankAction}`) }] : []),
    ...(r.fillOptimize ? [{ label: t("profiles.summary.fillOptimize"), value: t("profiles.brief.fill", { count: r.fillLookahead }) }] : []),
    ...(r.normalizeSize ? [{ label: t("profiles.summary.size"), value: sizeValue(r) }] : []),
    // Solo lo que se cifra (nunca una clave: un perfil no la guarda) y la verificación si no es la rápida.
    ...(r.encryptOutput ? [{ label: t("profiles.summary.encrypt"), value: t("profiles.summary.yes") }] : []),
    ...(r.verifyLevel !== "fast" ? [{ label: t("profiles.summary.verify"), value: t(`profiles.summary.verify_${r.verifyLevel}`) }] : []),
  ];
  return [
    { label: t("profiles.summary.pages"), value: r.maxPages == null ? t("profiles.summary.unlimited") : String(r.maxPages) },
    { label: t("profiles.summary.weight"), value: r.maxBytes == null ? t("profiles.summary.unlimited") : t("profiles.summary.weightValue", { mb: megabytes(r.maxBytes), slack: r.slackPercent }) },
    { label: t("profiles.summary.order"), value: r.descending ? t("profiles.summary.descending", { order }) : order },
    { label: t("profiles.summary.output"), value: t(`profiles.summary.layout_${r.layout}`) },
    { label: t("profiles.summary.template"), value: r.template },
    { label: t("profiles.summary.conflict"), value: t(`profiles.summary.conflict_${r.conflict}`) },
    { label: t("profiles.summary.originals"), value: t(`profiles.summary.originals_${r.originals}`) },
    { label: t("profiles.summary.bookmarks"), value: yesNo(r.bookmarks) },
    { label: t("profiles.summary.indexSheet"), value: yesNo(r.indexSheet) },
    { label: t("profiles.summary.metadata"), value: yesNo(r.lotMetadata) },
    { label: t("profiles.summary.runSummary"), value: yesNo(r.summary) },
    { label: t("profiles.summary.checkDuplicates"), value: yesNo(r.checkDuplicates) },
    ...recut,
    ...optional,
  ];
}
