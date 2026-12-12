import { formatBytes } from "./format";
import { PlanChart } from "./PlanChart";
import type { Plan } from "./types";

/** Métricas del plan de un vistazo y, a su lado, la gráfica de distribución de los lotes con la línea del límite. */
export function StatsStrip({ plan, maxPages }: { plan: Plan; maxPages: number | null }) {
  const { stats } = plan;
  const tiles: { label: string; value: string; warn?: boolean }[] = [
    { label: stats.lots === 1 ? "lote" : "lotes", value: String(stats.lots) },
    { label: "págs", value: String(stats.pages) },
    { label: "peso", value: formatBytes(stats.estBytes) },
    { label: "aprovechado", value: `${Math.round(stats.fill * 100)} %` },
  ];
  if (stats.low > 0) tiles.push({ label: stats.low === 1 ? "lote casi vacío" : "lotes casi vacíos", value: String(stats.low), warn: true });
  if (stats.exceeds > 0) tiles.push({ label: stats.exceeds === 1 ? "excede" : "exceden", value: String(stats.exceeds), warn: true });
  return (
    <div
      aria-label="Resumen del lote"
      role="group"
      className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-t bg-card px-6 py-2 short:py-1 text-xs text-muted-foreground tabular-nums max-[900px]:px-4"
    >
      {tiles.map((t) => (
        <span key={t.label} className="flex items-baseline gap-1.5">
          <strong className={t.warn ? "text-sm font-semibold text-warn" : "text-sm font-semibold text-foreground"}>{t.value}</strong>
          {t.label}
        </span>
      ))}
      {plan.lots.length > 0 && (
        <div className="flex min-w-[130px] flex-1 basis-[160px]">
          <PlanChart plan={plan} maxPages={maxPages} compact />
        </div>
      )}
    </div>
  );
}
