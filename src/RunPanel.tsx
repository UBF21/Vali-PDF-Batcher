import { useEffect, useMemo, useState } from "react";
import { useLocale } from "./i18n/useLocale";
import { Progress as ProgressBar } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { RunActions } from "./RunActions";
import { RunHeader } from "./RunHeader";
import { RunLots } from "./RunLots";
import { RunPhases } from "./RunPhases";
import { RunRail } from "./RunRail";
import { RunStage } from "./RunStage";
import { RunStats } from "./RunStats";
import { clampPct } from "./report";
import { deriveRun, phaseOf, type RunModel } from "./runModel";import type { DocInfo, OriginalsMode, Plan, Progress } from "./types";

const CANCEL_GRACE_MS = 20_000;

/** Segundos transcurridos desde que se montó el panel (la unión empieza con él); se detiene mientras está en pausa. */
function useElapsed(paused: boolean): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setS((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [paused]);
  return s;
}

/** Cancelar / pausar con sus estados: espera del resultado, aviso si la cancelación no termina y rechazo del backend. */
function useRunControls(progress: Progress | null, onCancel: () => Promise<boolean> | void, onPause?: (p: boolean) => Promise<boolean> | void) {
  const [cancelling, setCancelling] = useState(false);
  const [stalled, setStalled] = useState(false);
  // La pausa se aplica entre lotes; el panel se recrea en cada unión, así que arranca sin pausa.
  const [paused, setPaused] = useState(false);
  const [pausing, setPausing] = useState(false);
  useEffect(() => {
    if (progress === null) setCancelling(false);
  }, [progress]);
  // Si tras cancelar no llega el resultado final, se vuelve a ofrecer el botón en vez de quedar en espera.
  useEffect(() => {
    if (!cancelling) return;
    const t = setTimeout(() => {
      setCancelling(false);
      setStalled(true);
    }, CANCEL_GRACE_MS);
    return () => clearTimeout(t);
  }, [cancelling]);
  const togglePause = async () => {
    const next = !paused;
    setPausing(true);
    // Si el backend rechaza la pausa, el estado no cambia.
    if ((await onPause?.(next)) !== false) setPaused(next);
    setPausing(false);
  };
  const cancel = async () => {
    setStalled(false);
    setCancelling(true);
    // Si el backend rechaza la cancelación, el botón se vuelve a ofrecer.
    if ((await onCancel()) === false) setCancelling(false);
  };
  return { cancelling, stalled, paused, pausing, togglePause, cancel };
}

interface BodyProps {
  model: RunModel;
  paused: boolean;
  docsDone: number;
  pagesDone: number;
  elapsed: number;
  pct01: number;
}

/**
 * Zona central con su propio scroll (solo si la ventana es muy baja): a la izquierda la escena y la franja de lotes;
 * a la derecha las estadísticas y la lista de lotes. En ventana angosta todo va en una columna.
 */
function RunBody({ model, paused, docsDone, pagesDone, elapsed, pct01 }: BodyProps) {
  const { t } = useLocale();
  // Scroll nativo justificado: la escena y el carril de lotes se dimensionan contra la altura de esta zona (grid de filas que se estiran);
  // el contenedor de ScrollArea (display:block, alto automático) rompería ese cálculo. Solo desborda en ventanas muy bajas.
  return (
    <div
      data-slot="run-body"
      className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,21rem)] gap-4 overflow-y-auto px-6 py-4 max-[900px]:grid-cols-1 max-[900px]:px-4"
    >
      <div className="flex min-h-[300px] min-w-0 flex-col gap-3">
        <RunStage model={model} paused={paused} />
        <RunRail lots={model.lots} sealed={model.sealed} />
      </div>
      <div className="flex min-h-[220px] min-w-0 flex-col gap-3">
        <RunStats model={model} docsDone={docsDone} pagesDone={pagesDone} elapsed={elapsed} pct01={pct01} />
        <div className="flex min-h-0 flex-initial flex-col gap-2 rounded-xl border border-dashed p-3">
          <h3 className="flex items-baseline justify-between text-xs font-medium text-muted-foreground">
            <span>{t("run.lots")}</span>
            <b className="text-sm text-foreground tabular-nums">{model.sealed}</b>
          </h3>
          <RunLots lots={model.lots} pagesInLot={model.pagesInLot} />
        </div>
      </div>
    </div>
  );
}

/** Progreso de la unión: cabecera con animación, barra global, estadísticas, lote en curso, lotes y acciones. */
export function RunPanel({
  progress,
  plan,
  docs,
  onCancel,
  onPause,
  originalsMode = "keep",
}: {
  progress: Progress | null;
  plan: Plan | null;
  /** Documentos del plan (para el pie de páginas de cada hoja de la escena). */
  docs?: DocInfo[];
  onCancel: () => Promise<boolean> | void;
  onPause?: (paused: boolean) => Promise<boolean> | void;
  originalsMode?: OriginalsMode;
}) {
  const ctl = useRunControls(progress, onCancel, onPause);
  // La pausa pedida solo está confirmada cuando el motor dice que se detuvo (entre tramos, lotes o documentos): hasta entonces es «Pausando…».
  // Un motor que no informa `paused` (eventos antiguos) se da por detenido en cuanto se acepta la orden.
  const stopped = ctl.paused && (progress?.paused ?? true);
  const pausing = ctl.paused && !stopped;
  const elapsed = useElapsed(stopped);
  const pct01 = clampPct(progress?.pct ?? 0);
  const pct = Math.round(pct01 * 100);
  const model = useMemo(() => deriveRun(progress, plan, stopped, docs), [progress, plan, stopped, docs]);
  return (
    <section className="flex min-h-0 w-full flex-1 animate-rise flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
      <RunHeader progress={progress} model={model} paused={stopped} pausing={pausing} pct={pct} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 pt-4 max-[900px]:px-4">
        <RunPhases current={phaseOf(model)} paused={stopped} />
        <ProgressBar value={pct} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-labelledby="run-lot-line" className="h-3 min-w-48 flex-1" />
      </div>
      <RunBody model={model} paused={stopped} docsDone={model.docsJoined} pagesDone={model.pagesJoined} elapsed={elapsed} pct01={pct01} />
      <Separator />
      <RunActions
        originals={originalsMode}
        paused={ctl.paused}
        pausingNow={pausing}
        cancelling={ctl.cancelling}
        pausing={ctl.pausing}
        stalled={ctl.stalled}
        onPause={ctl.togglePause}
        onCancel={ctl.cancel}
      />
    </section>
  );
}
