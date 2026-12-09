import { api, pickSavePath } from "./api";
import { toCsv } from "./format";
import type { Finished, LotStatus } from "./types";

const STATUS: Record<LotStatus, string> = { sealed: "Sellado", skipped: "Omitido", failed: "Falló" };

export function buildReportRows(f: Finished): string[][] {
  const header = ["Lote", "Archivo", "Páginas", "Peso (bytes)", "Estado", "Detalle"];
  return [
    header,
    ...f.results.map((r) => [String(r.n), r.file ?? "", String(r.pages), String(r.bytes), STATUS[r.status], r.error ?? ""]),
  ];
}

/** Limita una fracción de progreso a [0, 1]; lo no finito cuenta como 0. */
export const clampPct = (p: number): number => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0);

export type BannerState = "error" | "cancelled" | "warnings" | "empty" | "success";

/** Estado visible del resultado. Un error interno, o que fallen todos los lotes, nunca se presenta como éxito. */
export function bannerState(f: Finished): BannerState {
  if (f.error != null) return "error";
  if (f.cancelled) return "cancelled";
  if (f.results.length === 0) return "empty";
  const failed = f.results.some((r) => r.status === "failed");
  if (failed && !f.results.some((r) => r.status === "sealed")) return "error";
  return failed ? "warnings" : "success";
}

/** Motivo del primer lote fallido (el mensaje del motor ya viene sin contraseñas), o null si ninguno falló. */
export function firstFailure(f: Finished): string | null {
  const r = f.results.find((x) => x.status === "failed");
  if (!r) return null;
  return `Lote ${r.n}: ${r.error?.trim() || "sin detalle"}`;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** `Reporte_{fecha}_{hora}.csv` con la hora local (spec §8.1); en UTC saldría el día siguiente por la noche. */
export const reportFileName = (d: Date): string =>
  `Reporte_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}.csv`;

/** Pide dónde guardar y escribe el reporte. Devuelve false si se canceló. */
export async function exportReport(f: Finished): Promise<boolean> {
  const path = await pickSavePath(reportFileName(new Date()));
  if (!path) return false;
  await api.exportText(path, toCsv(buildReportRows(f)));
  return true;
}
