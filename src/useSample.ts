import i18next from "i18next";
import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import type { Batch } from "./hooks";
import type { Settings } from "./types";

interface Deps {
  /** Carpeta de destino actual (vacía si el usuario aún no eligió una). */
  destination: string;
  updateSettings: (patch: Partial<Settings>) => void;
  batch: Pick<Batch, "addPaths" | "phase">;
  goToBatch: () => void;
}

/** Prepara el lote de práctica: crea los PDFs de ejemplo, los carga con el flujo normal y avisa de la contraseña. */
export function useSample({ destination, updateSettings, batch, goToBatch }: Deps) {
  const { addPaths, phase } = batch;
  return useCallback(async () => {
    if (phase === "running") {
      toast.error(i18next.t("hooksMsg.sampleBusy"));
      return;
    }
    try {
      const set = await api.createSamplePdfs();
      // Solo se propone un destino si el usuario aún no eligió uno: nunca se pisa el suyo.
      if (!destination.trim()) updateSettings({ destination: set.destination });
      goToBatch();
      await addPaths(set.paths);
      toast.info(i18next.t("hooksMsg.sampleTitle", { name: set.encrypted }), {
        description: i18next.t("hooksMsg.sampleBody", { password: set.password, damaged: set.damaged }),
        duration: 15000,
        // Abajo: arriba a la derecha taparía el indicador de pasos del encabezado.
        position: "bottom-left",
      });
    } catch (e) {
      toast.error(i18next.t("hooksMsg.sampleFailed", { error: describeError(e) }));
    }
  }, [phase, destination, updateSettings, goToBatch, addPaths]);
}
