import { cn } from "@/lib/utils";
import type { Plan } from "./types";

/** Una barra por lote, proporcional al límite de páginas; ámbar si queda bajo y tinta si excede. */
export function PlanChart({ plan, maxPages }: { plan: Plan; maxPages: number | null }) {
  const limit = maxPages ?? Math.max(1, ...plan.lots.map((l) => l.pages));
  return (
    <figure className="rounded-xl border bg-card p-4 shadow-xs" aria-label="Distribución de los lotes">
      <figcaption className="mb-2 flex justify-between gap-4 text-xs text-muted-foreground tabular-nums">
        <span>Lotes · límite {limit} págs</span>
        <span>
          {plan.stats.lots} {plan.stats.lots === 1 ? "lote" : "lotes"} · {Math.round(plan.stats.fill * 100)} % aprovechado
        </span>
      </figcaption>
      <div className="relative flex h-14 items-end gap-1.5">
        {maxPages !== null && (
          <div
            data-testid="limit-line"
            role="img"
            aria-label={`Límite: ${maxPages} páginas`}
            className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-foreground/40"
          />
        )}
        {plan.lots.map((l) => {
          const h = Math.min(100, Math.round((l.pages / limit) * 100));
          const low = !l.exceeds && maxPages !== null && l.pages * 100 < 60 * maxPages;
          return (
            <div key={l.n} className="relative h-full flex-1" title={`Lote ${l.n}: ${l.pages} págs`}>
              <div
                className={cn(
                  "absolute inset-x-0 bottom-0 rounded-t-sm",
                  l.exceeds ? "bg-foreground/70" : low ? "bg-warn" : "bg-bar",
                )}
                style={{ height: `${h}%` }}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Ámbar: lote con poco contenido. Oscuro: lote que excede el límite. Línea discontinua: el límite.
      </p>
    </figure>
  );
}
