import { memo } from "react";
import { cn } from "@/lib/utils";
import type { RunLotView } from "./runModel";

const Bar = memo(function Bar({ lot, h }: { lot: RunLotView; h: number }) {
  return (
    <i data-lot={lot.n} data-status={lot.status} title={`Lote ${lot.n} · ${lot.pages} págs`} className="run-bar relative block min-w-[2px] max-w-10 flex-1 rounded-t-[4px] bg-muted">
      <b
        className={cn(
          "absolute inset-x-0 bottom-0 block origin-bottom overflow-hidden rounded-t-[4px] transition-[transform,background-color] duration-300 ease-out motion-reduce:transition-none",
          lot.status === "sealed" ? "bg-primary" : lot.status === "failed" ? "bg-destructive/70" : lot.status === "pending" ? "bg-primary/20" : "bg-primary/55 motion-safe:animate-live",
        )}
        style={{ height: `${h}%` }}
      />
    </i>
  );
});

/** Barra por lote del plan (altura = páginas): pendiente tenue, en curso pulsando, sellado sólido, fallido en rojo. Decorativa. */
export function RunRail({ lots, sealed }: { lots: RunLotView[]; sealed: number }) {
  const max = Math.max(1, ...lots.map((l) => l.pages));
  return (
    <div aria-hidden data-testid="run-rail" className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>Lotes · cada barra es un lote del plan</span>
        <span>
          {sealed} de {lots.length} sellados
        </span>
      </div>
      <div className="flex h-10 items-stretch justify-start gap-[3px]">
        {lots.map((l) => (
          <Bar key={l.n} lot={l} h={Math.max(8, Math.round((l.pages / max) * 100))} />
        ))}
      </div>
    </div>
  );
}
