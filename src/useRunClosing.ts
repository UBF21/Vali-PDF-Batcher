import { useEffect, useState } from "react";
import type { Phase } from "./hooks";
import { bannerState } from "./report";
import type { Closing } from "./runSaveSteps";
import type { Finished } from "./types";

/** Verificaciones de «Guardar» todas marcadas antes de celebrar (referencia 02: `await S(420)` tras la última). */
export const CLOSING_SAVED_MS = 420;
/** Celebración (insignia, contador grande y ola de barras) antes de pasar al resultado. */
export const CLOSING_DONE_MS = 1300;

/**
 * Solo se celebra lo que el resultado llamará «Todo unido correctamente» (`bannerState` = success): sin cancelar, sin error, sin
 * lotes fallidos, sin pendientes fuera ni avisos. Así el cierre nunca contradice al resultado que viene después.
 */
export function celebrates(f: Finished | null, leftOutCount = 0): boolean {
  return !!f && bannerState(f, leftOutCount) === "success";
}

/**
 * Cierre de la escena (§11.2 puntos 6 y 7): al terminar una unión completa mientras se ve el panel, este sigue a la vista
 * `CLOSING_SAVED_MS` con las verificaciones hechas y `CLOSING_DONE_MS` con la celebración; después, el resultado. El trabajo ya
 * terminó (el motor no espera a la animación). Una unión cancelada, con fallos o ya terminada al montar va directa al resultado.
 */
export function useRunClosing(phase: Phase, finished: Finished | null, leftOutCount = 0): Closing | null {
  const [prev, setPrev] = useState(phase);
  const [closing, setClosing] = useState<Closing | null>(null);
  // Se decide en el mismo render en que cambia la fase: así el resultado no llega a pintarse un instante antes del cierre.
  if (prev !== phase) {
    setPrev(phase);
    setClosing(prev === "running" && phase === "finished" && celebrates(finished, leftOutCount) ? "saved" : null);
  }
  useEffect(() => {
    if (closing === null) return;
    const t = setTimeout(() => setClosing(closing === "saved" ? "done" : null), closing === "saved" ? CLOSING_SAVED_MS : CLOSING_DONE_MS);
    return () => clearTimeout(t);
  }, [closing]);
  return phase === "finished" ? closing : null;
}
