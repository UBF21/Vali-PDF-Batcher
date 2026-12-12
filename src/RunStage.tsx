import { useRef } from "react";
import type { RunModel } from "./runModel";
import { RunLotCard } from "./RunLotCard";
import { RunWall } from "./RunWall";
import { useReducedMotion } from "./useReducedMotion";
import { useRunFlights } from "./useRunFlights";

/**
 * Escena viva de la unión (referencia 02-animacion-proceso-v2): muro de PDFs en columnas por lote, tarjeta del lote en curso
 * con anillo y montón, hojas que vuelan con estela y cuadernillo que viaja a su barra. Conducida solo por el progreso real.
 * Decorativa (aria-hidden): lo accesible es la línea de estado y las estadísticas.
 */
export function RunStage({ model, paused }: { model: RunModel; paused: boolean }) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  useRunFlights(root, overlay, model, reduced);
  return (
    <div
      ref={root}
      aria-hidden
      data-testid="run-stage"
      data-paused={paused || undefined}
      data-reduced={reduced || undefined}
      className="@container relative flex min-h-[240px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-muted/30"
    >
      {/* Estrecho: el muro arriba y la tarjeta debajo; ancho: el muro a la izquierda y la tarjeta del lote a la derecha. */}
      <div className="flex min-h-0 flex-1 flex-col @min-[860px]:flex-row">
        <RunWall lots={model.lots} docsDone={model.docsDone} pending={model.pending} />
        <RunLotCard model={model} />
      </div>
      <div ref={overlay} aria-hidden className="pointer-events-none absolute inset-0 z-10" />
    </div>
  );
}
