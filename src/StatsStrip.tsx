import { useLocale } from "./i18n/useLocale";
import { formatBytes } from "./format";
import { PlanChart } from "./PlanChart";
import type { Plan } from "./types";

/** Métricas del plan de un vistazo y, a su lado, la gráfica de distribución de los lotes con la línea del límite. */
export function StatsStrip({ plan, maxPages }: { plan: Plan; maxPages: number | null }) {
  const { t } = useLocale();
  const { stats } = plan;
  const tiles: { id: string; label: string; value: string; warn?: boolean }[] = [
    { id: "lots", label: t("batch.stats.lots", { count: stats.lots }), value: String(stats.lots) },
    { id: "pages", label: t("batch.stats.pages"), value: String(stats.pages) },
    { id: "weight", label: t("batch.stats.weight"), value: formatBytes(stats.estBytes) },
    { id: "fill", label: t("batch.stats.fill"), value: t("batch.stats.percent", { n: Math.round(stats.fill * 100) }) },
  ];
  if (stats.low > 0) tiles.push({ id: "low", label: t("batch.stats.low", { count: stats.low }), value: String(stats.low), warn: true });
  if (stats.exceeds > 0) tiles.push({ id: "exceeds", label: t("batch.stats.exceeds", { count: stats.exceeds }), value: String(stats.exceeds), warn: true });
  return (
    <div
      aria-label={t("batch.stats.aria")}
      role="group"
      className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t bg-card px-6 py-2 short:py-1 text-xs text-muted-foreground tabular-nums max-[900px]:px-4"
    >
      {tiles.map((tile) => (
        <span key={tile.id} className="flex items-baseline gap-1.5">
          <strong className={tile.warn ? "text-sm font-semibold text-warn" : "text-sm font-semibold text-foreground"}>{tile.value}</strong>
          {tile.label}
        </span>
      ))}
      {stats.fillBefore != null && stats.advanced ? (
        <span data-testid="fill-gain" className="text-foreground">
          {t("rules.fill.gain", { before: t("batch.stats.percent", { n: Math.round(stats.fillBefore * 100) }), after: t("batch.stats.percent", { n: Math.round(stats.fill * 100) }) })}
        </span>
      ) : null}
      {plan.lots.length > 0 && (
        <div className="flex min-w-[130px] flex-1 basis-[160px]">
          <PlanChart plan={plan} maxPages={maxPages} compact />
        </div>
      )}
    </div>
  );
}
