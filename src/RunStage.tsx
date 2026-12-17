import { useRef, type CSSProperties } from "react";
import type { RunModel } from "./runModel";
import { RunLotCard } from "./RunLotCard";
import { RunDone, RunSaveList } from "./RunSave";
import { saveSteps, type Closing, type SaveOptions } from "./runSaveSteps";
import { RunWall } from "./RunWall";
import { useReducedMotion } from "./useReducedMotion";
import { useRunFlights } from "./useRunFlights";

const NO_OUTPUTS: SaveOptions = { originals: "keep", bookmarks: false, indexSheet: false };

interface Props {
  model: RunModel;
  paused: boolean;
  /** Cierre tras una unión completa (verificaciones hechas o celebración). */
  closing?: Closing | null;
  /** Qué escribe la corrida además de los lotes (textos de las verificaciones de «Guardar»). */
  outputs?: SaveOptions;
}

/** Lo que muestra la escena según el momento: muro y tarjeta al unir, verificaciones al guardar y celebración al terminar. */
function SceneBody({ model, closing, outputs, reduced }: { model: RunModel; closing: Closing | null; outputs: SaveOptions; reduced: boolean }) {
  if (closing === "done") return <RunDone lots={model.sealed} reduced={reduced} />;
  if (closing !== null || model.stage === "save") return <RunSaveList steps={saveSteps(model.phase, closing, outputs)} />;
  // Estrecho: el muro arriba y la tarjeta debajo; ancho: el muro a la izquierda y la tarjeta del lote a la derecha.
  return (
    <div aria-hidden data-testid="run-scene-art" className="flex min-h-0 flex-1 flex-col @min-[860px]:flex-row">
      <RunWall lots={model.lots} docsDone={model.docsDone} pending={model.pending} />
      <RunLotCard model={model} />
    </div>
  );
}

/**
 * Escena viva de la unión (referencia 02-animacion-proceso-v2): muro de PDFs en columnas por lote, tarjeta del lote en curso
 * con anillo y montón, hojas que vuelan con estela y cuadernillo que viaja a su barra; al guardar, la lista de verificaciones,
 * y al terminar, la celebración. Conducida solo por el progreso real. El muro, la tarjeta y los vuelos son decorativos
 * (aria-hidden); las verificaciones y el cierre son texto accesible.
 */
export function RunStage({ model, paused, closing = null, outputs = NO_OUTPUTS }: Props) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  useRunFlights(root, overlay, model, reduced);
  // El ritmo del lote acorta las animaciones CSS de la escena (sello, cinta, cuadernillo): una variable por lote, sin renders extra.
  const pace = { "--run-pace": String(model.pace ?? 1) } as CSSProperties;
  return (
    <div
      ref={root}
      data-testid="run-stage"
      data-paused={paused || undefined}
      data-reduced={reduced || undefined}
      data-closing={closing ?? undefined}
      style={pace}
      className="@container relative flex min-h-[240px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-muted/30"
    >
      <SceneBody model={model} closing={closing} outputs={outputs} reduced={reduced} />
      <div ref={overlay} aria-hidden className="pointer-events-none absolute inset-0 z-10" />
    </div>
  );
}
