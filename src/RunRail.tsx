import { memo, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import type { RunLotView } from "./runModel";

const Bar = memo(function Bar({ lot, h }: { lot: RunLotView; h: number }) {
  return (
    <i data-lot={lot.n} data-status={lot.status} title={`Lote ${lot.n} · ${lot.pages} págs`} className="run-bar relative block min-w-[2px] max-w-[var(--bar-max)] flex-1 rounded-t-[4px] bg-muted">
      <b
        className={cn(
          "absolute inset-x-0 bottom-0 block origin-bottom overflow-hidden rounded-t-[4px] transition-[transform,background-color] duration-300 ease-out motion-reduce:transition-none",
          lot.status === "sealed" ? "bg-primary" : lot.status === "failed" ? "bg-destructive/70" : lot.status === "skipped" ? "bg-muted-foreground/40" : lot.status === "pending" ? "bg-primary/20" : "bg-primary/55 motion-safe:animate-live",
        )}
        style={{ height: `${h}%` }}
      />
    </i>
  );
});

/** Ancho máximo de cada barra: ancho con pocos lotes (que no queden perdidas a la izquierda), fino con muchos. */
export function barMax(lots: number): number {
  return lots <= 4 ? 96 : lots <= 10 ? 64 : lots <= 20 ? 48 : 40;
}

/** Barra por lote del plan (altura = páginas): pendiente tenue, en curso pulsando, sellado sólido, fallido en rojo. Decorativa. */
export function RunRail({ lots, sealed }: { lots: RunLotView[]; sealed: number }) {
  const max = Math.max(1, ...lots.map((l) => l.pages));
  return (
    <div aria-hidden data-testid="run-rail" className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>Lotes · cada barra es un lote del plan</span>
        <span className="flex gap-2">
          <span>
            {sealed} de {lots.length} sellados
          </span>
          {lots.some((l) => l.status === "failed") && <span className="font-medium text-destructive">{lots.filter((l) => l.status === "failed").length} con fallo</span>}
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
