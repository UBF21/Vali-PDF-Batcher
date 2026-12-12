import { Lock } from "lucide-react";
import { memo } from "react";
import { cn } from "@/lib/utils";
import type { RunLotStatus, RunLotView } from "./runModel";

interface ColProps {
  n: number;
  docs: number;
  /** Índice global del primer documento del lote. */
  first: number;
  done: number;
  status: RunLotStatus;
  numbered: boolean;
}

const HEAD: Record<RunLotStatus, string> = {
  pending: "text-muted-foreground",
  active: "bg-primary text-primary-foreground font-semibold",
  paused: "bg-warning/20 text-warning font-semibold",
  sealed: "bg-success/15 text-success",
  failed: "bg-destructive/15 text-destructive",
};

/** Columna de un lote: cabecera con su número y un recuadro por documento (se apaga al unirse). Memoizada: solo se repinta si cambia. */
const Column = memo(function Column({ n, docs, first, done, status, numbered }: ColProps) {
  const live = status === "active" || status === "paused";
  return (
    <li data-lot={n} data-status={status} className="flex min-w-0 max-w-20 flex-1 flex-col items-center gap-1">
      <span className={cn("grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] leading-none tabular-nums transition-colors duration-200", HEAD[status])}>
        {numbered ? (status === "sealed" ? "✓" : n) : ""}
      </span>
      <div className="flex min-h-0 w-full max-w-[34px] flex-1 flex-col gap-[2px]">
        {Array.from({ length: docs }, (_, i) => (
          <span
            key={i}
            data-doc={first + i}
            data-state={i < done ? "done" : live ? "live" : "wait"}
            className={cn(
              "run-tile max-h-7 min-h-[2px] flex-1 rounded-[3px] border",
              i < done
                ? "border-success/40 bg-success/15"
                : live
                  ? "border-primary bg-primary/15 shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_28%,transparent)]"
                  : status === "failed"
                    ? "border-destructive/50 bg-destructive/10"
                    : "border-border bg-card",
            )}
          />
        ))}
      </div>
    </li>
  );
});

/** Muro de documentos: una columna por lote del plan y un recuadro por PDF. Decorativo (la información accesible está en las estadísticas y la lista de lotes). */
export function RunWall({ lots, docsDone, pending }: { lots: RunLotView[]; docsDone: number; pending: number }) {
  let first = 0;
  const numbered = lots.length <= 40;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col px-3 pt-3">
      <ul data-testid="run-wall" className="flex min-h-0 flex-1 justify-center gap-[3px]">
        {lots.map((l) => {
          const f = first;
          first += l.docs;
          return <Column key={l.n} n={l.n} docs={l.docs} first={f} done={Math.max(0, Math.min(l.docs, docsDone - f))} status={l.status} numbered={numbered} />;
        })}
      </ul>
      {pending > 0 && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-warning">
          <Lock className="size-3" aria-hidden />
          {pending === 1 ? "1 requiere atención" : `${pending} requieren atención`}
        </p>
      )}
    </div>
  );
}
