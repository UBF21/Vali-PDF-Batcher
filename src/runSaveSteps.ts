import i18next from "i18next";
import type { OriginalsMode } from "./types";

/** Cierre de la escena tras una unión completa: verificaciones de «Guardar» hechas y, después, la celebración (referencia 02). */
export type Closing = "saved" | "done";

export type SaveStepState = "pending" | "active" | "done";

export interface SaveStep {
  key: "lots" | "originals" | "report";
  label: string;
  state: SaveStepState;
}

/** Lo que la corrida escribe además de los lotes: decide el texto de la primera verificación y de la de originales. */
export interface SaveOptions {
  originals: OriginalsMode;
  bookmarks: boolean;
  indexSheet: boolean;
}

/** Fases del motor tras el último lote, en orden (`lib.rs`: save → originals (si no se conservan) → reports). */
const SAVE_PHASES = ["save", "originals", "reports"] as const;

/** En qué verificación va el motor: 0 lotes, 1 originales, 2 reporte; 3 = todo hecho (la unión terminó y empieza el cierre). */
export function saveStepAt(phase: string | null, closing?: Closing | null): number {
  if (closing) return SAVE_PHASES.length;
  const i = SAVE_PHASES.indexOf(phase as (typeof SAVE_PHASES)[number]);
  return Math.max(0, i);
}

function lotsLabel(o: SaveOptions): string {
  if (o.bookmarks && o.indexSheet) return i18next.t("run.save.lots.both");
  if (o.bookmarks) return i18next.t("run.save.lots.bookmarks");
  return o.indexSheet ? i18next.t("run.save.lots.index") : i18next.t("run.save.lots.plain");
}

/**
 * Lista de verificaciones de «Guardar» (§11.2 punto 6), enlazada a lo que el motor anuncia de verdad: los lotes (con sus
 * marcadores u hoja índice, escritos al sellar cada uno) quedan hechos al pasar de `save`; los originales con `originals`
 * (si se conservan, no hay nada que hacer y se marca a la vez que los lotes); el reporte con `reports`, y queda hecho cuando
 * la unión termina. Se marcan en ese orden, nunca antes de que el motor lo diga.
 */
export function saveSteps(phase: string | null, closing: Closing | null | undefined, o: SaveOptions): SaveStep[] {
  const at = saveStepAt(phase, closing);
  const state = (k: number): SaveStepState => (k < at ? "done" : k === at ? "active" : "pending");
  return [
    { key: "lots", label: lotsLabel(o), state: state(0) },
    { key: "originals", label: i18next.t(`run.save.originals.${o.originals}`), state: state(1) },
    { key: "report", label: i18next.t("run.save.report"), state: state(2) },
  ];
}

/** Valores por los que pasa el contador grande de lotes del cierre (la referencia cuenta 6, 12, 18, 24 y 26 para 26 lotes). */
export function countSteps(n: number): number[] {
  const steps = [0.23, 0.46, 0.69, 0.92].map((f) => Math.ceil(n * f)).filter((v) => v > 0 && v < n);
  return n > 0 ? [...new Set(steps), n] : [0];
}
