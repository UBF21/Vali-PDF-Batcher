import { useEffect, useRef, type RefObject } from "react";
import { boxIn, flyTrail, ripple } from "./runFlight";
import type { RunModel } from "./runModel";
import { RUN_TIMING, paced } from "./runPace";

type Ref = RefObject<HTMLDivElement | null>;

/** Tamaño de la hoja que vuela y de las del montón (referencia 02: `.fly`/`.ly` de 72×90). */
export const SHEET_W = 72;
export const SHEET_H = 90;

/** La última hoja unida vuela desde su recuadro del muro hasta lo alto del montón. */
function flyDoc(root: HTMLElement, overlay: HTMLElement, index: number, pace: number) {
  const tile = root.querySelector(`[data-doc="${index}"]`);
  const sheets = root.querySelectorAll('[data-testid="run-sheet"]');
  // En el avance real un lote entra de una vez y se sella: sin hojas apiladas, la hoja vuela al cuadernillo o al montón.
  const target = sheets[sheets.length - 1] ?? root.querySelector('[data-testid="run-booklet"]') ?? root.querySelector('[data-testid="run-stack"]');
  if (!tile || !target) return;
  const from = boxIn(tile, root);
  const to = boxIn(target, root);
  const s0 = Math.max(0.15, from.w / SHEET_W);
  const stagger = paced(RUN_TIMING.trailStagger, pace);
  void flyTrail(overlay, { piece: "run-fly", trail: "run-trail", w: SHEET_W, h: SHEET_H, from, to, s0, s1: 1, dur: paced(RUN_TIMING.docFlight, pace), lift: 44, rot: -6, stagger }).then(() =>
    ripple(overlay, "run-rip", to, 36, paced(RUN_TIMING.docRipple, pace), 0.4, 1.8),
  );
}

/** Onda de sellado y viaje del cuadernillo a su barra de la franja de lotes. */
function flySealed(root: HTMLElement, overlay: HTMLElement, lot: number, pace: number) {
  const card = root.querySelector('[data-testid="run-card"]');
  if (card) ripple(overlay, "run-shock", boxIn(card, root), 120, paced(RUN_TIMING.shock, pace), 0.5, 2.6);
  const book = root.querySelector<HTMLElement>('[data-testid="run-booklet"]');
  const bar = document.querySelector(`[data-testid="run-rail"] [data-lot="${lot}"]`);
  if (!book || !bar) return;
  const from = boxIn(book, root);
  const to = boxIn(bar, root);
  to.y -= 6;
  // El cuadernillo de la tarjeta cede su sitio al que viaja y vuelve a verse al llegar (la tarjeta sigue mostrando el lote sellado).
  book.style.transition = "none";
  book.style.opacity = "0";
  const stagger = paced(RUN_TIMING.trailStagger, pace);
  void flyTrail(overlay, { piece: "run-flybk", trail: "run-trailbk", w: 72, h: 96, from, to, s0: 1, s1: 0.22, dur: paced(RUN_TIMING.bookFlight, pace), lift: 56, rot: 8, label: `L${lot}`, stagger }).then(() => {
    ripple(overlay, "run-rip", to, 28, paced(RUN_TIMING.barRipple, pace), 0.5, 2.2);
    book.style.transition = "opacity 300ms ease-out";
    book.style.opacity = "1";
  });
}

/**
 * Lanza los vuelos cuando el progreso REAL avanza: una hoja por documento nuevo y un cuadernillo por lote sellado, con las
 * duraciones de la referencia divididas por el ritmo del lote (aceleración progresiva hasta +70 %). Solo se anima el último
 * avance (un salto grande no se encola) y con movimiento reducido no se anima nada.
 */
export function useRunFlights(root: Ref, overlay: Ref, model: RunModel, reduced: boolean) {
  const seen = useRef({ docs: model.docsDone, sealed: model.sealed });
  const { docsDone, sealed, current } = model;
  const pace = model.pace ?? 1;
  const lot = current?.n ?? sealed;
  const lotFailed = current?.status === "failed" || current?.status === "skipped";
  useEffect(() => {
    const prev = seen.current;
    seen.current = { docs: docsDone, sealed };
    const r = root.current;
    const o = overlay.current;
    if (reduced || !r || !o) return;
    if (docsDone > prev.docs && !lotFailed) flyDoc(r, o, docsDone - 1, pace);
    if (sealed > prev.sealed) flySealed(r, o, lot, pace);
    // El ritmo acompaña al avance (cambia con el lote), no lo dispara por sí solo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docsDone, sealed, lot, lotFailed, reduced, root, overlay]);
}
