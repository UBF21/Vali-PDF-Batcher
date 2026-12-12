import type { TFunction } from "i18next";
import { formatBytes } from "./format";
import type { Lot } from "./types";

/** Texto del chip de corte de un lote: «Lote 3 · 38/50 págs · ≈ 9,1 MB» (y «· excede el límite» si se pasa). */
export function cutText(t: TFunction, lot: Lot, maxPages: number | null): string {
  const pages = `${lot.pages}${maxPages ? `/${maxPages}` : ""}`;
  const base = t("lots.cut", { n: lot.n, pages, size: formatBytes(lot.estBytes) });
  return lot.exceeds ? `${base} · ${t("lots.exceeds")}` : base;
}

/** Rango de páginas que ocupa un documento dentro de su lote: «Pág 3» o «Págs 4–9». */
export const rangeText = (t: TFunction, r: { from: number; to: number }): string => (r.to > r.from ? t("grid.pages", { from: r.from, to: r.to }) : t("grid.page", { from: r.from }));
