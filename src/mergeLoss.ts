import i18next from "i18next";
import { joinList } from "./i18n/format";
import type { DocFeatures, DocInfo } from "./types";

/** Lo que la unión no conserva de un PDF (spec §17 R2), en el orden en que se avisa: firma, XFA, capas. */
export type LossKind = "signed" | "xfa" | "layers";
export const LOSS_KINDS: readonly LossKind[] = ["signed", "xfa", "layers"];

/** Nota del reporte de cada caso (los mismos textos que escribe el motor en `nota`). */
const REPORT_KEY: Record<LossKind, string> = { signed: "engine.report.signedLost", xfa: "engine.report.xfaLost", layers: "engine.report.layersLost" };
/** Parte del aviso agregado previo a unir. */
const SUMMARY_KEY: Record<LossKind, string> = { signed: "batch.mergeLossSigned", xfa: "batch.mergeLossXfa", layers: "batch.mergeLossLayers" };

/** Los casos presentes en un documento (o en lo que el motor devolvió de él). */
export const lossesOf = (f: DocFeatures | null | undefined): LossKind[] => LOSS_KINDS.filter((k) => !!f?.[k]);

/** Solo los tres rasgos de un documento, para enviarlos al motor; `undefined` si no hay ninguno (la petición queda como siempre). */
export function featuresOf(d: DocInfo): DocFeatures | undefined {
  const kinds = lossesOf(d);
  return kinds.length > 0 ? Object.fromEntries(kinds.map((k) => [k, true])) : undefined;
}

/** Nota de la fila del reporte o del plan: «firma digital invalidada al unir · …»; `null` si no hay nada que avisar. */
export function lossNote(f: DocFeatures | null | undefined): string | null {
  const kinds = lossesOf(f);
  return kinds.length > 0 ? kinds.map((k) => i18next.t(REPORT_KEY[k] as never) as string).join(" · ") : null;
}

/** Cuántos documentos hay de cada caso y cuántos tienen alguno. */
export interface LossCounts {
  total: number;
  signed: number;
  xfa: number;
  layers: number;
}

/** Un documento partido en piezas (modo dividir) cuenta una vez: las piezas comparten su ruta. */
export function countLosses(docs: readonly (DocInfo | undefined)[]): LossCounts {
  const counts: LossCounts = { total: 0, signed: 0, xfa: 0, layers: 0 };
  const seen = new Set<string>();
  for (const d of docs) {
    if (!d || seen.has(d.path)) continue;
    seen.add(d.path);
    const kinds = lossesOf(d);
    if (kinds.length > 0) counts.total++;
    for (const k of kinds) counts[k]++;
  }
  return counts;
}

/** Aviso agregado previo a unir: «2 documentos tienen algo que la unión no conserva (1 firmado: …, 1 con capas: …)». */
export function lossSummary(c: LossCounts): string {
  const parts = LOSS_KINDS.filter((k) => c[k] > 0).map((k) => i18next.t(SUMMARY_KEY[k] as never, { count: c[k] }) as string);
  const what = joinList(parts, i18next.t("engine.list.and"));
  return i18next.t("batch.mergeLoss", { count: c.total, what });
}
