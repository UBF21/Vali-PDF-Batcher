import { Stat } from "./ResultStats";
import { clock, etaSeconds, type RunModel } from "./runModel";

interface Props {
  model: RunModel;
  docsDone: number;
  pagesDone: number;
  elapsed: number;
  pct01: number;
}

/** Estadísticas en vivo: lotes listos, documentos, páginas (números animados) y tiempo transcurrido / restante. */
export function RunStats({ model, docsDone, pagesDone, elapsed, pct01 }: Props) {
  const eta = etaSeconds(elapsed, pct01);
  return (
    <div aria-label="Estadísticas de la unión" role="group" className="grid w-full grid-cols-4 gap-3 max-[900px]:grid-cols-2">
      <Stat value={model.sealed} suffix={`/ ${model.lots.length}`} label="Lotes listos" />
      <Stat value={docsDone} suffix={`/ ${model.totalDocs}`} label="Documentos" />
      <Stat value={pagesDone} suffix={`/ ${model.totalPages}`} label="Páginas" />
      <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border bg-background/60 px-4 py-3">
        <strong data-testid="run-elapsed" className="text-3xl leading-none font-semibold tabular-nums">
          {clock(elapsed)}
        </strong>
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {eta === null ? "Transcurrido" : `Transcurrido · faltan ~${clock(eta)}`}
        </span>
      </div>
    </div>
  );
}
