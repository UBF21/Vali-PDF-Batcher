import NumberFlow from "@number-flow/react";
import { Check } from "lucide-react";
import i18next from "i18next";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";
import { formatPages } from "./format";
import type { RunLotView, RunModel } from "./runModel";
import "./run-motion.css";

const CIRC = 251.3;
const MAX_SHEETS = 6;

/** Una hoja del montón: cada PDF que entra al lote cae sobre las anteriores (con el pie de sus páginas si se conocen). */
function Sheet({ i, fresh, pages }: { i: number; fresh: boolean; pages?: number }) {
  return (
    <span
      data-testid="run-sheet"
      className={cn("absolute h-[60px] w-12 overflow-hidden rounded-md border bg-card shadow-xs", fresh && "run-sheet-in")}
      style={{ left: i % 2 ? 24 : 16, bottom: 4 + i * 5, zIndex: i + 1 }}
    >
      <span className="absolute inset-x-2 top-2.5 h-1 w-1/2 rounded-sm bg-foreground/30" />
      <span className="absolute inset-x-2 top-6 bottom-3 rounded-sm bg-[repeating-linear-gradient(to_bottom,var(--border)_0_3px,transparent_3px_8px)]" />
      {pages ? <span className="absolute right-1 bottom-1 rounded bg-foreground px-1 text-[10px] leading-4 text-card tabular-nums">{pages}</span> : null}
    </span>
  );
}

/** Cuadernillo del lote ya sellado: lomo, cinta de atado y marca de comprobado. */
function Booklet({ lot }: { lot: RunLotView }) {
  const { t } = useLocale();
  return (
    <span
      data-testid="run-booklet"
      className="run-pop-in absolute bottom-2 left-3 grid h-24 w-[72px] place-content-center rounded-l-sm rounded-r-xl bg-primary text-center text-primary-foreground shadow-md"
    >
      <span className="absolute inset-y-0 left-0 w-2.5 rounded-l-sm bg-black/25" />
      <span className="run-band-in absolute inset-x-0 top-[44%] h-2.5 bg-success/90" />
      <b className="relative pl-2 text-lg leading-tight">{t("run.booklet", { n: lot.n })}</b>
      <small className="relative pl-2 text-[11px] opacity-90">{formatPages(lot.pages)}</small>
      <Check className="absolute top-1 right-1 size-3.5" aria-hidden />
    </span>
  );
}

/** Anillo con las páginas del lote en curso. */
function PageRing({ done, total, sealing }: { done: number; total: number; sealing: boolean }) {
  const { t } = useLocale();
  const frac = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="relative size-[88px] shrink-0">
      <svg viewBox="0 0 104 104" className="size-full -rotate-90">
        <circle cx="52" cy="52" r="40" fill="none" strokeWidth="8" className="stroke-muted" />
        <circle
          cx="52"
          cy="52"
          r="40"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={CIRC}
          strokeDashoffset={CIRC * (1 - frac)}
          className={cn("transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none", sealing ? "stroke-success" : "stroke-primary")}
        />
      </svg>
      <span className="absolute inset-0 grid place-content-center text-center">
        <NumberFlow value={done} className="text-xl leading-none font-semibold tabular-nums" />
        <small className="text-[11px] whitespace-nowrap text-muted-foreground">{t("run.ringTotal", { total })}</small>
      </span>
    </div>
  );
}

function caption(model: RunModel): string {
  const { current, docsInLot, sealing, stage } = model;
  const t = i18next.t.bind(i18next);
  if (sealing) return t("run.card.sealed");
  if (current?.status === "failed") return t("run.detail.failed");
  if (current?.status === "skipped") return t("run.detail.skipped");
  if (!current) return stage === "analyze" ? t("run.card.analyze") : stage === "group" ? t("run.card.group") : stage === "save" ? t("run.card.save") : t("run.card.preparing");
  if (model.phase === "index") return t("run.card.index");
  return t("run.card.docsOf", { count: current.docs, done: docsInLot });
}

/** Tarjeta del lote en curso: nombre y avance, anillo de páginas y montón de hojas (o cuadernillo sellado). */
export function RunLotCard({ model }: { model: RunModel }) {
  const { t } = useLocale();
  const { current, docsInLot, pagesInLot, sealing } = model;
  const docPages = current?.docPages ?? [];
  const shownFrom = Math.max(0, docsInLot - MAX_SHEETS);
  const shown = Math.min(docsInLot, MAX_SHEETS);
  return (
    <div
      data-testid="run-card"
      data-sealed={sealing || undefined}
      className={cn(
        "relative z-[1] mx-auto mt-2 mb-3 flex w-[min(380px,calc(100%-24px))] shrink-0 flex-col gap-1 rounded-xl border bg-card px-4 py-2 shadow-md transition-colors duration-200 @min-[860px]:m-auto @min-[860px]:mr-4 @min-[860px]:w-[340px] @min-[860px]:gap-2 @min-[860px]:py-4",
        sealing && "border-success/50",
      )}
    >
      <p className="flex items-baseline gap-2 text-sm">
        <b>{current ? t("run.card.lotN", { n: current.n }) : model.stage === "save" ? t("run.card.saving") : model.stage === "waiting" ? t("run.card.waiting") : t("run.card.preparingRun")}</b>
        <span className="truncate text-xs text-muted-foreground tabular-nums">{caption(model)}</span>
      </p>
      <div className="flex items-center justify-between gap-4">
        <PageRing done={pagesInLot} total={current?.pages ?? 0} sealing={sealing} />
        <div className="relative h-24 w-24 shrink-0" data-testid="run-stack">
          {!sealing &&
            Array.from({ length: shown }, (_, i) => {
              const g = shownFrom + i;
              return <Sheet key={`${current?.n}-${g}`} i={i} fresh={g === docsInLot - 1} pages={docPages[g]} />;
            })}
          {sealing && current && <Booklet lot={current} />}
        </div>
      </div>
      {sealing && (
        <span className="run-stamp absolute top-2 right-3 flex items-center gap-1 rounded-full bg-success/15 py-0.5 pr-2 pl-1 text-xs font-semibold text-success">
          <Check className="size-3" aria-hidden />
          {t("run.status.sealed")}
        </span>
      )}
    </div>
  );
}
