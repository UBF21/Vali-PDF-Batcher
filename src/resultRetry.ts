import type { TFunction } from "i18next";
import { MAX_RETRIES, retryableLots } from "./retry";
import type { Finished } from "./types";

/** Lo que el resultado muestra del reintento de lotes fallidos (P4): el botón, su contador, el resumen y el último error. */
export interface RetryView {
  /** El botón «Reintentar N lotes fallidos»; ausente si no hay nada que reintentar o no se puede. */
  button?: { count: number; onClick: () => void; disabled: boolean };
  /** «Reintentos: n de 5» o, agotados, el aviso del límite; `null` sin reintentos hechos. */
  note: string | null;
  /** «Reintento: 1 de 1 lotes sellados.» tras fundir un reintento; `null` si la corrida no se reintentó. */
  summary: string | null;
  /** Por qué no se pudo lanzar el último reintento. */
  error: string | null;
}

/**
 * Prepara lo que `ResultBanner` pinta del reintento. Sin `onRetryFailed` (quien lo aloja no lo ofrece) no hay botón; con los cinco
 * reintentos gastados el botón queda deshabilitado y el aviso explica por qué.
 */
export function retryView(t: TFunction, finished: Finished, attempts: number, onRetryFailed: (() => void) | undefined, error: string | null): RetryView {
  const count = retryableLots(finished.results).length;
  const spent = attempts >= MAX_RETRIES;
  const note = spent ? t("result.retryLimit", { count: MAX_RETRIES }) : attempts > 0 ? t("result.retryAttempts", { count: attempts, max: MAX_RETRIES }) : null;
  const r = finished.retry;
  return {
    ...(onRetryFailed && count > 0 ? { button: { count, onClick: onRetryFailed, disabled: spent } } : {}),
    note,
    summary: r ? t("result.retrySummary", { ok: r.sealed, total: r.requested }) : null,
    error: error ? t("result.err.retry", { error }) : null,
  };
}
