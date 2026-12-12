import NumberFlow from "@number-flow/react";
import { Clock, Files, Layers, List } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { clock, etaSeconds, type RunModel } from "./runModel";

interface Props {
  model: RunModel;
  docsDone: number;
  pagesDone: number;
  elapsed: number;
  pct01: number;
}

function Met({ icon: Icon, label, children, note, extra }: { icon: ComponentType<{ className?: string }>; label: string; children: ReactNode; note: ReactNode; extra?: string | null }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3 rounded-xl border bg-background/60 p-2.5")}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-brand">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <small className="block truncate text-xs leading-tight text-muted-foreground">{label}</small>
        <strong className="flex items-baseline gap-1 text-lg leading-tight font-semibold tabular-nums">
          {children}
          <span className="truncate text-xs font-normal text-muted-foreground">{note}</span>
        </strong>
        {extra && <small className="block truncate text-xs leading-tight text-muted-foreground tabular-nums">{extra}</small>}
      </div>
    </div>
  );
}

/** Estadísticas en vivo: lotes listos, documentos, páginas (números animados) y tiempo transcurrido / restante. */
export function RunStats({ model, docsDone, pagesDone, elapsed, pct01 }: Props) {
  const eta = etaSeconds(elapsed, pct01);
  return (
    <div aria-label="Estadísticas de la unión" role="group" className="grid w-full grid-cols-2 gap-2">
      <Met icon={Layers} label="Lotes listos" note={`/ ${model.lots.length}`}>
        <NumberFlow value={model.sealed} locales="es" />
      </Met>
      <Met icon={Files} label="Documentos" note={`/ ${model.totalDocs}`}>
        <NumberFlow value={docsDone} locales="es" />
      </Met>
      <Met icon={List} label="Páginas" note={`/ ${model.totalPages}`}>
        <NumberFlow value={pagesDone} locales="es" />
      </Met>
      <Met icon={Clock} label="Transcurrido" note="" extra={eta === null ? null : `faltan ~${clock(eta)}`}>
        <span data-testid="run-elapsed">{clock(elapsed)}</span>
      </Met>
    </div>
  );
}
