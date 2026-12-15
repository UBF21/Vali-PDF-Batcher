import { memo, type CSSProperties } from "react";
import { useLocale } from "./i18n/useLocale";
import { formatPages } from "./format";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";
import type { RunLotView } from "./runModel";

const Bar = memo(function Bar({ lot, h }: { lot: RunLotView; h: number }) {
  const { t } = useLocale();
  return (
    <Hint label={t("run.rail.bar", { n: lot.n, pages: formatPages(lot.pages) })}>
    <i data-lot={lot.n} data-status={lot.status} className="run-bar relative block min-w-[2px] max-w-[var(--bar-max)] flex-1 rounded-t-[4px] bg-muted">
      <b
        className={cn(
          "absolute inset-x-0 bottom-0 block origin-bottom overflow-hidden rounded-t-[4px] transition-[transform,background-color] duration-300 ease-out motion-reduce:transition-none",
          lot.status === "sealed" ? "bg-primary" : lot.status === "failed" ? "bg-destructive/70" : lot.status === "skipped" ? "bg-muted-foreground/40" : lot.status === "pending" ? "bg-primary/20" : "bg-primary/55 motion-safe:animate-live",
        )}
        style={{ height: `${h}%` }}
      />
    </i>
    </Hint>
  );
});

/** Ancho máximo de cada barra: ancho con pocos lotes (que no queden perdidas a la izquierda), fino con muchos. */
export function barMax(lots: number): number {
  return lots <= 4 ? 96 : lots <= 10 ? 64 : lots <= 20 ? 48 : 40;
}

/** Barra por lote del plan (altura = páginas): pendiente tenue, en curso pulsando, sellado sólido, fallido en rojo. Decorativa. */
export function RunRail({ lots, sealed }: { lots: RunLotView[]; sealed: number }) {
  const { t } = useLocale();
  const max = Math.max(1, ...lots.map((l) => l.pages));
  return (
    <div aria-hidden data-testid="run-rail" className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{t("run.rail.caption")}</span>
        <span className="flex gap-2">
          <span>
            {t("run.rail.sealed", { sealed, total: lots.length })}
          </span>
          {lots.some((l) => l.status === "failed") && <span className="font-medium text-destructive">{t("run.rail.failed", { count: lots.filter((l) => l.status === "failed").length })}</span>}
        </span>
      </div>
      <div className="flex h-10 items-stretch justify-center gap-[3px]" style={{ "--bar-max": `${barMax(lots.length)}px` } as CSSProperties}>
        {lots.map((l) => (
          <Bar key={l.n} lot={l} h={Math.max(8, Math.round((l.pages / max) * 100))} />
        ))}
      </div>
    </div>
  );
}
