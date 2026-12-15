import { useLocale } from "./i18n/useLocale";
import { Hint } from "@/components/Hint";
import { cn } from "@/lib/utils";
import type { Plan } from "./types";

interface Props {
  plan: Plan;
  maxPages: number | null;
  /** Variante en línea para la franja de resumen: sin tarjeta, barras bajas y sin leyenda. */
  compact?: boolean;
}

/** Una barra por lote, proporcional al límite de páginas; ámbar si queda bajo y tinta si excede. */
export function PlanChart({ plan, maxPages, compact = false }: Props) {
  const { t, fmt } = useLocale();
  const limit = maxPages ?? Math.max(1, ...plan.lots.map((l) => l.pages));
  const summary = t("plan.summary", { limit: t("units.pages", { count: limit, num: fmt.int(limit) }) });
  return (
    <figure
      data-testid="plan-chart"
      className={cn("min-w-0", compact ? "flex flex-1 items-center gap-3" : "rounded-xl border bg-card p-4 shadow-xs")}
      aria-label={t("plan.aria")}
    >
      {compact ? (
        <figcaption className="shrink-0 text-xs text-muted-foreground tabular-nums max-[900px]:sr-only">{summary}</figcaption>
      ) : (
        <figcaption className="mb-2 flex justify-between gap-4 text-xs text-muted-foreground tabular-nums">
          <span>{summary}</span>
          <span>
            {t("plan.used", { count: plan.stats.lots, fill: Math.round(plan.stats.fill * 100) })}
          </span>
        </figcaption>
      )}
      <div className={cn("relative flex items-end gap-[3px]", compact ? "h-10 min-w-24 flex-1 short:h-7" : "h-14 gap-1.5")}>
        {maxPages !== null && (
          <div
            data-testid="limit-line"
            role="img"
            aria-label={t("plan.limitAria", { count: maxPages })}
            className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-foreground/40"
          />
        )}
        {plan.lots.map((l) => {
          const h = Math.max(4, Math.min(100, Math.round((l.pages / limit) * 100)));
          const low = !l.exceeds && maxPages !== null && l.pages * 100 < 60 * maxPages;
          return (
            <Hint key={l.n} label={t(l.exceeds ? "plan.bar.exceeds" : low ? "plan.bar.low" : "plan.bar.ok", { n: l.n, pages: t("units.pages", { count: l.pages, num: fmt.int(l.pages) }) })}>
            {/* data-state va en el disparador del tooltip: el del hijo prevalece sobre el «open/closed» de Radix y conserva ok/low/exceeds. */}
            <div data-state={l.exceeds ? "exceeds" : low ? "low" : "ok"} className={cn("relative h-full min-w-[2px] flex-1", compact && "max-w-7")}>
              <div
                className={cn("absolute inset-x-0 bottom-0 rounded-t-sm", l.exceeds ? "bg-foreground/70" : low ? "bg-warn" : "bg-bar")}
                style={{ height: `${h}%` }}
              />
            </div>
            </Hint>
          );
        })}
      </div>
      {!compact && (
        <p className="mt-2 text-xs text-muted-foreground">{t("plan.legend")}</p>
      )}
    </figure>
  );
}
