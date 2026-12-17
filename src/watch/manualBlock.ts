import i18next from "i18next";
import { autoRunActive } from "./runnerDeps";
import { isMergeRunning } from "./watchRunner";

/**
 * Motivo de que la unión manual no arranque. Si el motor dice «ya hay una unión en curso» y es la automática de la carpeta vigilada,
 * se dice así (spec G §3.4, `watch.manualBlocked`); cualquier otro error se describe como siempre.
 */
export function manualStartError(e: unknown, describe: (e: unknown) => string): string {
  return isMergeRunning(e) && autoRunActive() ? i18next.t("watch.manualBlocked") : describe(e);
}
