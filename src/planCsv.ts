import { api, pickSavePath } from "./api";
import i18next from "i18next";
import { toCsv } from "./format";
import { currentLocale } from "./i18n";
import { leftOutReason } from "./labels";
import { effectivePages } from "./lots";
import { lossNote } from "./mergeLoss";
import type { DocInfo, Plan } from "./types";

/** Columnas del CSV del plan (spec §5.20): lo que se uniría, sin ejecutar nada. */
export const PLAN_HEADER = ["lote", "orden_en_lote", "documento", "ruta", "paginas", "pagina_inicio_en_lote", "pagina_fin_en_lote", "peso_bytes", "estado", "nota"];

/**
 * Una fila por documento de cada lote, con las páginas que ocuparía dentro de él, y después una por cada pendiente que
 * quedaría fuera. Solo datos del plan: nunca contraseñas.
 */
export function buildPlanRows(docs: DocInfo[], plan: Plan): string[][] {
  // La columna de páginas omitidas (en blanco) solo existe si alguna se omite: sin ellas el CSV es el de siempre.
  const withOmitted = plan.lots.some((l) => l.docs.some((i) => (docs[i]?.omitPages?.length ?? 0) > 0));
  const rows: string[][] = [withOmitted ? [...PLAN_HEADER, "paginas_omitidas"] : PLAN_HEADER];
  for (const lot of plan.lots) {
    let page = 1;
    lot.docs.forEach((i, k) => {
      const d = docs[i];
      if (!d) return;
      const pages = effectivePages(d);
      const from = lot.advanced?.find((a) => a.doc === i)?.from;
      const notes = [
        d.piece ? i18next.t("engine.report.piece", { n: d.piece.n, total: d.piece.total, from: d.piece.from, to: d.piece.to }) : null,
        from !== undefined ? i18next.t("engine.report.advanced", { from }) : null,
        d.omitPages?.length ? i18next.t("engine.report.blankOmitted", { pages: listFormat(d.omitPages) }) : null,
        lot.exceeds ? i18next.t("data.planNote.exceeds") : null,
        d.readOnly ? i18next.t("data.planNote.readOnly") : null,
        lossNote(d),
      ].filter((x): x is string => !!x);
      rows.push([String(lot.n), String(k + 1), d.name, d.path, String(pages), String(page), String(Math.max(page, page + pages - 1)), String(d.size), i18next.t("data.planStatus.ready"), notes.join(" · "), ...(withOmitted ? [(d.omitPages ?? []).join(";")] : [])]);
      page += pages;
    });
  }
  for (const i of plan.pending) {
    const d = docs[i];
    if (!d) continue;
    rows.push(["", "", d.name, d.path, d.pages == null ? "" : String(d.pages), "", "", String(d.size), i18next.t("data.planStatus.pending"), i18next.t("data.planNote.notJoined", { reason: leftOutReason(d.status) }), ...(withOmitted ? [""] : [])]);
  }
  return rows;
}

/** «2 y 5», «2, 5 y 7» en el idioma actual. */
const listFormat = (pages: number[]): string => new Intl.ListFormat(currentLocale(), { style: "long", type: "conjunction" }).format(pages.map(String));

const two = (n: number): string => String(n).padStart(2, "0");

/** `Plan_{fecha}_{hora}.csv` con la hora local. */
export const planFileName = (d: Date): string =>
  `Plan_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}.csv`;

/** Pide dónde guardar y escribe el plan. Devuelve la ruta elegida, o null si se canceló. */
export async function exportPlan(docs: DocInfo[], plan: Plan): Promise<string | null> {
  const path = await pickSavePath(planFileName(new Date()));
  if (!path) return null;
  await api.exportText(path, toCsv(buildPlanRows(docs, plan), currentLocale()));
  return path;
}
