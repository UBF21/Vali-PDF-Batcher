import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "./api";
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
      toast.error("Espera a que termine la unión en curso.");
      return;
    }
    try {
      const set = await api.createSamplePdfs();
      // Solo se propone un destino si el usuario aún no eligió uno: nunca se pisa el suyo.
      if (!destination.trim()) updateSettings({ destination: set.destination });
      goToBatch();
      await addPaths(set.paths);
      toast.info(`${set.encrypted} es el PDF cifrado de práctica`, {
        description: `Su contraseña es ${set.password}. Escríbela en su fila de los pendientes y pulsa «Probar»: al acertar entra en el plan. ${set.damaged} es el PDF dañado a propósito: quedará como pendiente («Dañado») y no se unirá. Los demás se unen con normalidad.`,
        duration: 15000,
        // Abajo: arriba a la derecha taparía el indicador de pasos del encabezado.
        position: "bottom-left",
      });
    } catch (e) {
      toast.error(`No se pudo preparar el ejemplo: ${e}`);
    }
  }, [phase, destination, updateSettings, goToBatch, addPaths]);
}
