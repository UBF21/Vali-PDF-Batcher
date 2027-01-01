import i18next from "i18next";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import type { StoreIssue } from "./versioned";

/** Almacenes del backend con copia de seguridad previa (los mismos que `load_store`/`save_store`). */
export type StoreName = "history" | "memory" | "profiles" | "settings" | "watch";

const done = new Set<StoreName>();
const inFlight = new Map<StoreName, Promise<void>>();

/** Un almacén cargado dañado o reparado se va a reescribir: antes se guarda una copia del archivo original (una sola vez por sesión). */
export const needsBackup = (issue: StoreIssue): boolean => issue === "corrupt" || issue === "repaired";

function backupOnce(name: StoreName): Promise<void> {
  const running = inFlight.get(name);
  if (running) return running;
  const p = api.backupStore(name).then(
    () => void done.add(name),
    (e) => {
      inFlight.delete(name);
      throw e;
    },
  );
  inFlight.set(name, p);
  return p;
}

/**
 * Ejecuta `save` tras la copia de seguridad que corresponda al estado de carga. Si la copia falla, rechaza SIN guardar
 * (el archivo original queda intacto); la siguiente edición lo vuelve a intentar.
 */
export function guardedSave(name: StoreName, issue: StoreIssue, save: () => Promise<void>): Promise<void> {
  if (!needsBackup(issue) || done.has(name)) return save();
  return backupOnce(name).then(save);
}

/** Deja constancia visible de que un almacén no se pudo leer (el error real, no solo «dañado»). */
export function reportLoadFailure(what: string, error: unknown): void {
  console.error(`[store] could not read ${what}:`, error);
  toast.error(i18next.t("app.loadFailed", { what, error: describeError(error) }));
}

/** Solo para pruebas: olvida las copias ya hechas. */
export function resetBackupsForTests(): void {
  done.clear();
  inFlight.clear();
}
