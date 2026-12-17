import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
import { createRunControl, isStopped, type RunControl } from "./runControl";
import { deriveRun, phaseOf, type RunModel } from "./runModel";
import type { Closing, SaveOptions } from "./runSaveSteps";
import type { DocInfo, OriginalsMode, Plan, Progress } from "./types";

/** Re-pinta cada segundo mientras la unión no está detenida; los segundos los lleva el control (sobrevive al cambio de vista). */
function useElapsed(control: RunControl, stopped: boolean): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (stopped) return;
    const t = setInterval(() => tick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [control, stopped]);
  return control.elapsedSeconds();
}

/**
 * Cancelar / pausar con sus estados. Sin `shared` el panel crea los suyos (pruebas y usos sueltos); en la app los aloja `useBatch`,
 * porque el panel se desmonta al cambiar de vista y la pausa del motor sigue.
 */
function useRunControls(shared: RunControl | undefined, onCancel: () => Promise<boolean> | void, onPause?: (p: boolean) => Promise<boolean> | void) {
  const [own] = useState(() => createRunControl());
  const control = shared ?? own;
  const state = useSyncExternalStore(control.subscribe, control.get);
  return { ...state, control, togglePause: () => control.togglePause(onPause), cancel: () => control.cancel(onCancel) };
}

interface BodyProps {
  model: RunModel;
  paused: boolean;
  docsDone: number;
  pagesDone: number;
  elapsed: number;
  pct01: number;
  closing: Closing | null;
  outputs: SaveOptions;
}

/**
 * Zona central con su propio scroll (solo si la ventana es muy baja): a la izquierda la escena y la franja de lotes;
 * a la derecha las estadísticas y la lista de lotes. En ventana angosta todo va en una columna.
 */
function RunBody({ model, paused, docsDone, pagesDone, elapsed, pct01, closing, outputs }: BodyProps) {
  const { t } = useLocale();
  // Scroll nativo justificado: la escena y el carril de lotes se dimensionan contra la altura de esta zona (grid de filas que se estiran);
  // el contenedor de ScrollArea (display:block, alto automático) rompería ese cálculo. Solo desborda en ventanas muy bajas.
  return (
    <div
      data-slot="run-body"
      className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,21rem)] gap-4 overflow-y-auto px-6 py-4 max-[900px]:grid-cols-1 max-[900px]:px-4"
    >
      <div className="flex min-h-[300px] min-w-0 flex-col gap-3">
        <RunStage model={model} paused={paused} closing={closing} outputs={outputs} />
        <RunRail lots={model.lots} sealed={model.sealed} wave={closing === "done"} />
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
  control,
  outputs,
  closing = null,
}: {
  progress: Progress | null;
  plan: Plan | null;
  /** Documentos del plan (para el pie de páginas de cada hoja de la escena). */
  docs?: DocInfo[];
  onCancel: () => Promise<boolean> | void;
  onPause?: (paused: boolean) => Promise<boolean> | void;
  originalsMode?: OriginalsMode;
  /** Controles de la corrida alojados fuera del panel (ver `runControl.ts`). */
  control?: RunControl;
  /** Marcadores y hoja índice de la corrida (textos de las verificaciones de «Guardar»). */
  outputs?: { bookmarks: boolean; indexSheet: boolean };
  /** Cierre tras una unión completa (`useRunClosing`): verificaciones hechas y celebración antes del resultado. */
  closing?: Closing | null;
}) {
  const ctl = useRunControls(control, onCancel, onPause);
  // La pausa pedida solo está confirmada cuando el motor dice que se detuvo (entre tramos, lotes o documentos): hasta entonces es «Pausando…».
  const stopped = isStopped(ctl.paused, progress?.paused);
  // Repetir la anotación es inocuo (en la app ya la hace `useBatch`); sin control compartido es la única que hay.
  useEffect(() => ctl.control.noteEngine(progress?.paused), [ctl.control, progress?.paused]);
  const pausing = ctl.paused && !stopped;
  const elapsed = useElapsed(ctl.control, stopped || closing != null);
  const pct01 = closing ? 1 : clampPct(progress?.pct ?? 0);
  const pct = Math.round(pct01 * 100);
  const model = useMemo(() => deriveRun(progress, plan, stopped, docs), [progress, plan, stopped, docs]);
  const saveOpts = useMemo(() => ({ originals: originalsMode, bookmarks: outputs?.bookmarks ?? false, indexSheet: outputs?.indexSheet ?? false }), [originalsMode, outputs?.bookmarks, outputs?.indexSheet]);
  return (
    <section data-testid="run-panel" className="flex min-h-0 w-full flex-1 animate-rise flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
      <RunHeader progress={progress} model={model} paused={stopped} pausing={pausing} pct={pct} closing={closing != null} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-6 pt-4 max-[900px]:px-4">
        <RunPhases current={closing ? 4 : phaseOf(model)} paused={stopped} />
        <ProgressBar value={pct} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-labelledby="run-lot-line" className="h-2 min-w-48 flex-1" />
      </div>
      <RunBody model={model} paused={stopped} docsDone={model.docsJoined} pagesDone={model.pagesJoined} elapsed={elapsed} pct01={pct01} closing={closing ?? null} outputs={saveOpts} />
      <Separator />
      <RunActions
        inert={closing != null}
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
