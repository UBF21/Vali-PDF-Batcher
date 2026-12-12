import { useCallback, useState } from "react";
import i18next from "i18next";
import { toast } from "sonner";
import type { Phase } from "./hooks";
import { applyRules, rulesOf, sameRules } from "./profiles";
import type { Profiles } from "./useProfiles";
import type { Settings } from "./types";

interface Deps {
  settings: Settings;
  update: (s: Settings) => void;
  profiles: Pick<Profiles, "all" | "setActive">;
  batch: { phase: Phase; paths: string[] };
  goToBatch: () => void;
}

/** Perfil a la espera de que el usuario confirme porque hay documentos cargados que se recalcularían. */
export interface PendingApply {
  id: string;
  name: string;
  docs: number;
}

/**
 * Aplicar un perfil al lote (spec §5.16): cambia solo las reglas (nunca destino, vista ni contraseñas).
 * Con una unión en curso no se aplica; con documentos cargados se pide confirmación porque los lotes se recalculan.
 */
export function useApplyProfile({ settings, update, profiles, batch, goToBatch }: Deps) {
  const [pending, setPending] = useState<PendingApply | null>(null);
  const { all, setActive } = profiles;

  const commit = useCallback(
    (id: string) => {
      const profile = all.find((p) => p.id === id);
      if (!profile) return;
      if (!sameRules(rulesOf(settings), profile.rules)) update(applyRules(settings, profile.rules));
      setActive(id);
      goToBatch();
    },
    [all, settings, update, setActive, goToBatch],
  );

  const request = useCallback(
    (id: string) => {
      const profile = all.find((p) => p.id === id);
      if (!profile) return;
      if (batch.phase === "running") {
        toast.error(i18next.t("profiles.waitRunToast"));
        return;
      }
      const changes = !sameRules(rulesOf(settings), profile.rules);
      if (changes && batch.phase === "idle" && batch.paths.length > 0) setPending({ id, name: profile.name, docs: batch.paths.length });
      else commit(id);
    },
    [all, settings, batch.phase, batch.paths.length, commit],
  );

  const confirm = useCallback(() => {
    if (pending) commit(pending.id);
    setPending(null);
  }, [pending, commit]);
  const cancel = useCallback(() => setPending(null), []);
  return { request, pending, confirm, cancel };
}
