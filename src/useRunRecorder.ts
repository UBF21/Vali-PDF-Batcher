import { useCallback } from "react";
import { buildEntry } from "./history";
import type { Finished } from "./types";
import type { RunInfo } from "./hooks";
import { rulesOf, sameRules } from "./profiles";
import type { History } from "./useHistory";
import type { Profiles } from "./useProfiles";
import { newId } from "./versioned";

/**
 * Registra en el historial cada unión que termina (también con avisos, fallo o cancelación), con el perfil activo
 * y si las reglas usadas ya no coincidían con él. Nunca lanza: el historial es accesorio de la unión.
 */
export function useRunRecorder(profiles: Pick<Profiles, "active">, history: Pick<History, "add" | "upsert">) {
  const { active } = profiles;
  const { add, upsert } = history;
  return useCallback(
    (finished: Finished, run: RunInfo) => {
      const modified = !sameRules(active.rules, rulesOf(run.settings));
      const profile = { id: active.id, name: active.name, modified };
      const retries = run.retries ?? 0;
      const entry = buildEntry(finished, { id: run.entryId ?? newId(), startedAt: run.startedAt, durationMs: run.durationMs, settings: run.settings, profile, leftOut: run.leftOut, retries });
      // Un reintento de lotes fallidos actualiza la entrada de su corrida (estado final por lote); no crea otra.
      if (retries > 0) upsert(entry);
      else add(entry);
    },
    [active, add, upsert],
  );
}
