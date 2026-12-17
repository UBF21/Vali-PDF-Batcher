import { useCallback, useEffect, useRef, useState } from "react";
import { paced, runPace } from "../runPace";
import type { Progress } from "../types";

/** Cuánto se mantiene a la vista un lote recién sellado antes de pasar a lo siguiente (primer lote; ver `sealDwell`). */
export const SEAL_DWELL_MS = 700;

/** El evento anuncia un lote sellado (la misma condición con la que la escena dibuja el cuadernillo). */
export function announcesSeal(p: Progress): boolean {
  return p.phase === "seal" && p.outcomes.some((o) => o.n === p.lot && o.status === "sealed");
}

/** Pausa tras sellar el lote de `p`: se acorta con el ritmo progresivo (700 ms en el primero, ≈ 412 ms en el último). */
export function sealDwell(p: Progress): number {
  return paced(SEAL_DWELL_MS, runPace(p.lot, p.lotsTotal));
}

/**
 * Estado del progreso de la unión con una pausa tras cada lote sellado. El motor anuncia el sellado y, a los pocos milisegundos, el
 * lote siguiente: sin esta pausa React pinta solo lo último, y el anillo lleno, el cuadernillo y su vuelo a la franja nunca llegan a
 * verse. Lo que llega durante la pausa no se encola, solo cuenta lo último, así que la pantalla nunca va más de `SEAL_DWELL_MS` por
 * detrás del motor y el retraso no se acumula en una unión larga. `null` (reinicio) se aplica siempre al instante.
 */
export function useProgressDwell(): [Progress | null, (p: Progress | null) => void] {
  const [shown, setShown] = useState<Progress | null>(null);
  const latest = useRef<Progress | null>(null);
  const holdUntil = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((p: Progress | null) => {
    setShown(p);
    holdUntil.current = p && announcesSeal(p) ? performance.now() + sealDwell(p) : 0;
  }, []);

  const push = useCallback(
    (p: Progress | null) => {
      latest.current = p;
      clearTimeout(timer.current);
      const wait = holdUntil.current - performance.now();
      if (p === null || wait <= 0) {
        show(p);
        return;
      }
      timer.current = setTimeout(() => show(latest.current), wait);
    },
    [show],
  );

  useEffect(() => () => clearTimeout(timer.current), []);
  return [shown, push];
}
