import { api, pickSavePath } from "./api";
import i18next from "i18next";
import { joinList } from "./i18n/format";
import { currentLocale } from "./i18n";
import { toCsv } from "./format";
import { leftOutReason } from "./labels";
import { lossNote } from "./mergeLoss";
import { errorText, lotLabel, partsList, recutGroups, renderMsg, techDetail, warningText } from "./recut";
import type { Finished, LeftOut, LotDoc, LotResult, LotStatus, OriginalOutcome, OriginalsMode } from "./types";

/** Estado de un lote en el idioma activo (los mismos textos que escribe el motor en su reporte). */
const statusText = (s: LotStatus): string => i18next.t(`engine.report.${s}`);

/** Columnas del reporte: exactamente las del spec §8.2, en su orden (el motor escribe el mismo CSV en el destino). */
export const REPORT_HEADER = [
  "lote",
  "archivo_salida",
  "orden_en_lote",
  "orden_original",
  "documento",
  "ruta_original",
  "paginas",
  "pagina_inicio_en_lote",
  "pagina_fin_en_lote",
  "peso_bytes",
  "sha256",
  "estado",
  "nota",
  "destino_original",
];

/** Columna que se añade AL FINAL solo cuando alguna página se dejó fuera por estar en blanco (spec C). */
export const OMITTED_COLUMN = "paginas_omitidas";
/** Columna final (tras `paginas_omitidas`) que solo existe si se verificó más allá del nivel rápido: `estandar`, `completa`, `parcial` o `fallo: …`. Espejo del motor. */
export const VERIFY_COLUMN = "verificacion";

/** Valor de `verificacion` de un lote: la clave estable del nivel (nunca traducida) y, si no pasó, `fallo: ` con la causa. */
export function verifyCell(r: LotResult): string {
  switch (r.verified) {
    case "standard":
      return "estandar";
    case "full":
      return "completa";
    case "partial":
      return "parcial";
    case "failed":
      return `fallo: ${errorText(r) ?? ""}`;
    default:
      return "";
  }
}

const BLANK = (n: number): string[] => Array<string>(n).fill("");

const indexNote = (r: LotResult): string | null => (r.indexPages ? i18next.t("engine.report.indexNote", { pages: r.indexPages }) : null);
/** Por qué no se movió o copió un original, en el idioma actual (con su código si lo trae). */
const originalError = (o: OriginalOutcome | null | undefined): string => (o?.errorMsg ? renderMsg(o.errorMsg) : (o?.error ?? ""));
/** «Faltan piezas» no es un fallo de este documento: va en la columna `destino_original`, no como nota. */
const missingPieces = (o: OriginalOutcome | null | undefined): boolean => o?.errorMsg?.code === "engine.originals.missingPieces";
const originalNote = (d: LotDoc | undefined): string | null =>
  d?.original?.error && !missingPieces(d.original) ? i18next.t("engine.report.originalNotMoved", { error: originalError(d.original) }) : null;
const pieceNote = (d: LotDoc | undefined): string | null =>
  d?.piece ? i18next.t("engine.report.piece", { n: d.piece.n, total: d.piece.total, from: d.piece.from, to: d.piece.to }) : null;
const advancedNote = (d: LotDoc | undefined): string | null => (d?.fromPos ? i18next.t("engine.report.advanced", { from: d.fromPos }) : null);
/** Páginas en blanco que se dejaron fuera, y las detectadas que no (mismos textos y orden que el reporte del motor). */
const blankOmittedNote = (d: LotDoc | undefined): string | null =>
  d?.omitted?.length ? i18next.t("engine.report.blankOmitted", { pages: joinList(d.omitted.map(String), i18next.t("engine.list.and")) }) : null;
const blankMarkedNote = (d: LotDoc | undefined): string | null => (d?.blankMarked?.length ? i18next.t("engine.report.blankMarked", { count: d.blankMarked.length }) : null);

/**
 * Posición original (desde 1) de cada documento de los resultados, en el orden en que aparecen. Sin documentos adelantados es el
 * propio orden; uno adelantado (`fromPos`) ocupa su posición original y los demás conservan su orden relativo (igual que el motor).
 */
export function originalPositions(results: LotResult[]): number[] {
  const docs = results.flatMap((r) => r.docs ?? []);
  const moved = docs.flatMap((d, i) => (d.fromPos ? [{ i, pos: d.fromPos }] : [])).sort((a, b) => a.pos - b.pos || a.i - b.i);
  if (moved.length === 0) return docs.map((_, i) => i + 1);
  const isMoved = new Set(moved.map((m) => m.i));
  const rest = docs.map((_, i) => i).filter((i) => !isMoved.has(i));
  const out = new Array<number>(docs.length).fill(0);
  let next = 0;
  let r = 0;
  for (let pos = 1; pos <= docs.length; pos++) {
    if (next < moved.length && moved[next].pos <= pos) out[moved[next++].i] = pos;
    else if (r < rest.length) out[rest[r++]] = pos;
  }
  for (; next < moved.length; next++) out[moved[next].i] = docs.length;
  return out;
}

/** Nota de un lote re-cortado por peso: de qué lote salió, cómo se dividió y cuánto pesaba (mismo texto que el reporte del motor). */
function recutNote(results: LotResult[], r: LotResult): string | null {
  if (!r.recut) return null;
  const group = recutGroups(results).find((g) => g.n === r.n);
  if (!group) return null;
  return i18next.t("engine.report.recutNote", { from: r.n, parts: partsList(group), first: r.recut.firstBytes, limit: r.recut.limitBytes, part: r.bytes });
}

/**
 * Nota de una fila: «excede el límite», si el lote lleva hoja índice, el motivo del lote, su aviso y lo que pasó con el
 * original, separados por « · » (mismo orden y texto que el reporte que escribe el motor).
 */
function noteOf(results: LotResult[], r: LotResult, d: LotDoc | undefined): string {
  // Lo que la unión no conservó (firma, XFA, capas): solo si el lote se unió, igual que el motor.
  const lost = r.status === "sealed" ? lossNote(d?.features) : null;
  const parts = [pieceNote(d), advancedNote(d), blankOmittedNote(d), blankMarkedNote(d), r.exceeds ? i18next.t("engine.report.exceeds") : null, indexNote(r), lost, recutNote(results, r), errorText(r), warningText(r), originalNote(d)];
  return parts.filter((p): p is string => !!p).join(" · ");
}

/**
 * Filas del CSV: una por documento de cada lote (con su rango de páginas dentro del lote y el destino de su original)
 * y, después, una por cada pendiente que quedó fuera (solo su nombre y motivo: nunca ruta ni contraseña).
 * Un lote sin detalle de documentos (resultado antiguo) ocupa una sola fila.
 */
export function buildReportRows(f: Finished, leftOut: LeftOut[] = []): string[][] {
  const positions = originalPositions(f.results);
  let seen = 0;
  // La columna de páginas omitidas solo existe si algún documento dejó páginas fuera: sin ellas el CSV es el de siempre.
  const withOmitted = f.results.some((r) => (r.docs ?? []).some((d) => (d.omitted?.length ?? 0) > 0));
  // Y la de verificación solo si algún lote se verificó más allá de la rápida (con el nivel por defecto el CSV es el de siempre).
  const withVerify = f.results.some((r) => r.verified != null && r.verified !== "fast");
  const header = [...REPORT_HEADER, ...(withOmitted ? [OMITTED_COLUMN] : []), ...(withVerify ? [VERIFY_COLUMN] : [])];
  const extra = (d?: LotDoc, r?: LotResult): string[] => [...(withOmitted ? [(d?.omitted ?? []).join(";")] : []), ...(withVerify ? [r ? verifyCell(r) : ""] : [])];
  const rows: string[][] = [header];
  for (const r of f.results) {
    const head = [lotLabel(r.n, r.part), r.file ?? ""];
    const docs = r.docs ?? [];
    if (docs.length === 0) {
      rows.push([...head, ...BLANK(8), "", statusText(r.status), noteOf(f.results, r, undefined), "", ...extra(undefined, r)]);
      continue;
    }
    docs.forEach((d, i) => {
      const order = positions[seen++];
      rows.push([
        ...head,
        String(i + 1),
        String(order),
        d.name,
        d.path,
        String(d.pages),
        String(d.startPage),
        String(d.endPage),
        d.size == null ? "" : String(d.size),
        d.sha256 ?? "",
        statusText(r.status),
        noteOf(f.results, r, d),
        d.original?.target ?? (missingPieces(d.original) ? originalError(d.original) : ""),
        ...extra(d, r),
      ]);
    });
  }
  for (const l of leftOut) {
    const row = BLANK(header.length);
    row[REPORT_HEADER.indexOf("documento")] = l.name;
    row[REPORT_HEADER.indexOf("estado")] = i18next.t("engine.report.pending");
    row[REPORT_HEADER.indexOf("nota")] = i18next.t("engine.report.notJoined", { reason: leftOutReason(l.status) });
    rows.push(row);
  }
  return rows;
}

export interface OriginalsSummary {
  mode: OriginalsMode;
  dir: string;
  /** Originales copiados o movidos sin ningún problema. */
  done: number;
  /** Los que no se pudieron tratar (o se copiaron pero no se pudieron retirar), con su motivo. */
  failures: { name: string; error: string }[];
}

/** Originales que no se pudieron copiar, mover o retirar, con su motivo. */
const originalFailures = (f: Finished): { name: string; error: string }[] =>
  f.results.flatMap((r) => r.docs ?? []).filter((d) => d.original?.error).map((d) => ({ name: d.name, error: originalError(d.original) }));

/** Resumen de lo hecho con los originales; null si se dejaron como estaban o no se actuó. */
export function originalsSummary(f: Finished): OriginalsSummary | null {
  if (!f.originals) return null;
  const docs = f.results.flatMap((r) => r.docs ?? []);
  const failures = originalFailures(f);
  const done = docs.filter((d) => d.original && !d.original.error && d.original.target).length;
  return { mode: f.originals.mode, dir: f.originals.dir, done, failures };
}

/** Avisos de los reportes automáticos que el motor no pudo escribir en el destino. */
export const reportErrors = (f: Finished): string[] => f.reports?.errors ?? [];

/** Nombres de los reportes automáticos que sí se escribieron. */
export const reportFileNames = (f: Finished): string[] => (f.reports?.files ?? []).map((x) => x.path.split(/[/\\]/).pop() ?? x.path);

/** Lotes sellados que quedaron sin algo accesorio (p. ej. sin marcadores). */
export const lotWarnings = (f: Finished): string[] =>
  f.results.flatMap((r) => {
    const w = warningText(r);
    return w ? [i18next.t("result.lotPrefix", { lot: lotLabel(r.n, r.part), text: w })] : [];
  });

/** Limita una fracción de progreso a [0, 1]; lo no finito cuenta como 0. */
export const clampPct = (p: number): number => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0);

export type BannerState = "error" | "cancelled" | "warnings" | "empty" | "success";

/** Estado visible del resultado. Un error interno, o que fallen todos los lotes, nunca se presenta como éxito. */
export function bannerState(f: Finished, leftOutCount = 0): BannerState {
  if (f.error != null) return "error";
  if (f.cancelled) return "cancelled";
  if (f.results.length === 0) return "empty";
  const failed = f.results.some((r) => r.status === "failed");
  if (failed && !f.results.some((r) => r.status === "sealed")) return "error";
  const caveats = lotWarnings(f).length > 0 || originalFailures(f).length > 0 || reportErrors(f).length > 0;
  return failed || leftOutCount > 0 || caveats ? "warnings" : "success";
}

/** Motivo del primer lote fallido (el mensaje del motor ya viene sin contraseñas), o null si ninguno falló. */
export function firstFailure(f: Finished): string | null {
  const r = f.results.find((x) => x.status === "failed");
  if (!r) return null;
  return i18next.t("result.lotPrefix", { lot: lotLabel(r.n, r.part), text: errorText(r)?.trim() || i18next.t("result.noDetail") });
}

/** Texto original de la herramienta del primer lote fallido (el «detalle técnico» bajo su motivo traducido), o null si no hay. */
export function firstFailureDetail(f: Finished): string | null {
  return techDetail(f.results.find((x) => x.status === "failed")?.errorMsg);
}

const two = (n: number): string => String(n).padStart(2, "0");

/** `Reporte_{fecha}_{hora}.csv` con la hora local (spec §8.1); en UTC saldría el día siguiente por la noche. */
export const reportFileName = (d: Date): string =>
  `Reporte_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}.csv`;

/** Pide dónde guardar y escribe el reporte. Devuelve false si se canceló. */
export async function exportReport(f: Finished, leftOut: LeftOut[] = []): Promise<boolean> {
  const path = await pickSavePath(reportFileName(new Date()));
  if (!path) return false;
  await api.exportText(path, toCsv(buildReportRows(f, leftOut), currentLocale()));
  return true;
}
