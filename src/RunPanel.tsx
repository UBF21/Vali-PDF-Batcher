import { useEffect, useMemo, useState } from "react";
import { Progress as ProgressBar } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { RunActions } from "./RunActions";
import { RunHeader } from "./RunHeader";
import { RunLots } from "./RunLots";
import { RunStage } from "./RunStage";
import { RunStats } from "./RunStats";
import { clampPct } from "./report";
import { deriveRun, type RunModel } from "./runModel";
import type { OriginalsMode, Plan, Progress } from "./types";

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

/** Zona central con su propio scroll: escena del lote en curso y lista de lotes. */
function RunBody({ model, paused }: { model: RunModel; paused: boolean }) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-6 overflow-y-auto p-6 max-[900px]:grid-cols-1 max-[900px]:p-4">
      <RunStage model={model} paused={paused} />
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-semibold">Lotes</h3>
        <RunLots lots={model.lots} pagesInLot={model.pagesInLot} />
      </div>
    </div>
  );
}

/** Progreso de la unión: cabecera con animación, barra global, estadísticas, lote en curso, lotes y acciones. */
export function RunPanel({
  progress,
  plan,
  onCancel,
  onPause,
  originalsMode = "keep",
}: {
  progress: Progress | null;
  plan: Plan | null;
  onCancel: () => Promise<boolean> | void;
  onPause?: (paused: boolean) => Promise<boolean> | void;
  originalsMode?: OriginalsMode;
}) {
  const ctl = useRunControls(progress, onCancel, onPause);
  const elapsed = useElapsed(ctl.paused);
  const pct01 = clampPct(progress?.pct ?? 0);
  const pct = Math.round(pct01 * 100);
  const model = useMemo(() => deriveRun(progress, plan, ctl.paused), [progress, plan, ctl.paused]);
  return (
    <section className="flex min-h-0 w-full animate-rise flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
      <RunHeader progress={progress} model={model} paused={ctl.paused} pct={pct} />
      <div className="flex flex-col gap-4 px-6 pt-4 max-[900px]:px-4">
        <ProgressBar value={pct} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-labelledby="run-lot-line" className="h-3" />
        <RunStats model={model} docsDone={progress?.pdfsDone ?? 0} pagesDone={progress?.pagesDone ?? 0} elapsed={elapsed} pct01={pct01} />
      </div>
      <RunBody model={model} paused={ctl.paused} />
      <Separator />
      <RunActions
        originals={originalsMode}
        paused={ctl.paused}
        cancelling={ctl.cancelling}
        pausing={ctl.pausing}
        stalled={ctl.stalled}
        onPause={ctl.togglePause}
        onCancel={ctl.cancel}
      />
    </section>
  );
}
