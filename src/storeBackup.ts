import i18next from "i18next";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import type { StoreIssue } from "./versioned";

/** Almacenes del backend con copia de seguridad previa (los mismos que `load_store`/`save_store`). */
export type StoreName = "history" | "memory" | "profiles" | "settings" | "watch";

const done = new Set<StoreName>();
const inFlight = new Map<StoreName, Promise<void>>();
// Almacenes que se cargaron dañados o reparados y aún no tienen copia: la marca sobrevive a un respaldo fallido y a que el
// llamador olvide su estado de carga, así el archivo original nunca se sobrescribe sin copia.
const pending = new Set<StoreName>();
// Guardados de un mismo almacén en orden: el último en llegar al disco es siempre el último pedido.
const chains = new Map<StoreName, Promise<unknown>>();
const busy = new Map<StoreName, number>();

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
  if (needsBackup(issue)) pending.add(name);
  const task = () => (pending.has(name) && !done.has(name) ? backupOnce(name).then(save) : save());
  const waiting = busy.get(name) ?? 0;
  // Sin nada en curso se guarda al instante; si no, detrás de lo anterior.
  const run = waiting === 0 ? task() : (chains.get(name) ?? Promise.resolve()).then(task, task);
  busy.set(name, waiting + 1);
  const settled = run.then(() => undefined, () => undefined).then(() => void busy.set(name, (busy.get(name) ?? 1) - 1));
  chains.set(name, settled);
  return run;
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
  pending.clear();
  chains.clear();
  busy.clear();
}
