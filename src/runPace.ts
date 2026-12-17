/**
 * Ritmo de la escena «uniendo» (referencia 02-animacion-proceso-v2-aprobada, `boost = 1 + 0.7 * (li / 25)`): cada lote va más
 * deprisa que el anterior, del ×1 del primero al ×1,7 del último (+70 %). Solo acorta la animación; nunca retrasa el motor.
 */

/** Aceleración máxima del último lote respecto del primero. */
export const PACE_BOOST = 0.7;

/** Duraciones de la referencia a ×1 (ms). Normativas: las aserciones de geometría y tiempo del e2e las comparan con estas. */
export const RUN_TIMING = {
  /** Vuelo de una hoja del muro al montón. */
  docFlight: 180,
  /** Vuelo del cuadernillo sellado a su barra. */
  bookFlight: 260,
  /** Retraso entre la pieza y cada copia de su estela. */
  trailStagger: 26,
  /** Onda al llegar una hoja al montón. */
  docRipple: 260,
  /** Onda al llegar el cuadernillo a su barra. */
  barRipple: 320,
  /** Onda de choque del sellado. */
  shock: 520,
  /** Reordenado FLIP de la lista de lotes. */
  flip: 200,
  /** Escalonado de la ola de barras del cierre. */
  waveStagger: 24,
  /** Paso del contador grande de lotes del cierre. */
  bigStep: 70,
} as const;

/**
 * Factor de ritmo del lote `lot` (1..total): 1 en el primero y 1 + PACE_BOOST en el último; 1 si no hay más de un lote o el número
 * no es válido.
 */
export function runPace(lot: number, total: number): number {
  if (!Number.isFinite(lot) || !Number.isFinite(total) || total <= 1) return 1;
  const i = Math.min(total - 1, Math.max(0, Math.floor(lot) - 1));
  return 1 + (PACE_BOOST * i) / (total - 1);
}

/** Duración `ms` al ritmo `pace` (redondeada a milisegundos enteros). */
export function paced(ms: number, pace: number): number {
  return Math.round(ms / (pace > 0 ? pace : 1));
}
