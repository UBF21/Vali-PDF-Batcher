import { formatBytes } from "./format";
import type { Plan } from "./types";

/** Métricas del plan de un vistazo, en una fila compacta (reemplaza al gráfico grande de lotes). */
export function StatsStrip({ plan }: { plan: Plan }) {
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
    <div aria-label="Resumen del lote" role="group" className="flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t bg-card px-6 py-2 text-xs text-muted-foreground tabular-nums max-[900px]:px-4">
      {tiles.map((t) => (
        <span key={t.label} className="flex items-baseline gap-1.5">
          <strong className={t.warn ? "text-sm font-semibold text-warn" : "text-sm font-semibold text-foreground"}>{t.value}</strong>
          {t.label}
        </span>
      ))}
    </div>
  );
}
