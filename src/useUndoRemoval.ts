import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import i18next from "i18next";
import type { Batch, RemovalSnapshot } from "./hooks";

/** Cuánto tiempo se puede deshacer un quitado. */
export const UNDO_MS = 10_000;

type ToastId = string | number;
interface Pending {
  snapshot: RemovalSnapshot;
  toastId: ToastId;
  /** Cómo quedó la lista justo tras quitar: si cambia por cualquier otra causa, la instantánea ya no vale. */
  expected: string[];
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((p, i) => p === b[i]);

/** ¿El foco está en un campo de texto? Ahí Ctrl+Z es del campo, no nuestro. */
export function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return el !== null && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA");
}

/** ¿Es Ctrl+Z (o Cmd+Z) a secas? */
export const isUndoKey = (e: KeyboardEvent): boolean => (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z";

/** Ctrl+Z llama a `run` mientras `active()` sea cierto y el foco no esté en un campo de texto. */
function useUndoShortcut(active: () => boolean, run: () => void) {
  const latest = useRef({ active, run });
  latest.current = { active, run };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isUndoKey(e) || !latest.current.active() || typingInField(e.target)) return;
      e.preventDefault();
      latest.current.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** El aviso «Se quitaron N documentos» con su botón «Deshacer»; `onClosed` se llama al pasar los 10 s. */
function showRemoved(count: number, name: string | undefined, message: string | undefined, onUndo: () => void, onClosed: () => void): ToastId {
  const text = message ?? (count === 1 && name ? i18next.t("undo.removedNamed", { name }) : i18next.t("undo.removed", { count }));
  return toast(text, {
    duration: UNDO_MS,
    action: { label: i18next.t("common.undo"), onClick: onUndo },
    onAutoClose: onClosed,
  });
}

/**
 * Quitar documentos de la lista con «Deshacer» (aviso de 10 s y Ctrl+Z). Solo hay un quitado deshacible a la vez: uno nuevo reemplaza al
 * anterior. Deja de poder deshacerse si empieza una unión (la lista ya no es editable) o al pasar el tiempo.
 */
export function useUndoRemoval(batch: Pick<Batch, "removeWithUndo" | "restorePaths" | "phase" | "duplicatePaths" | "paths">) {
  const pending = useRef<Pending | null>(null);
  const { removeWithUndo, restorePaths, duplicatePaths } = batch;
  const idle = batch.phase === "idle";
  const { paths } = batch;

  const dismiss = useCallback(() => {
    if (pending.current) toast.dismiss(pending.current.toastId);
    pending.current = null;
  }, []);

  const undo = useCallback(() => {
    const current = pending.current;
    if (!current) return;
    dismiss();
    if (!idle) return void toast.info(i18next.t("undo.expired"));
    restorePaths(current.snapshot);
    toast.success(i18next.t("undo.restored", { count: current.snapshot.removed.length }), { duration: 3000 });
  }, [dismiss, idle, restorePaths]);
  const undoRef = useRef(undo);
  undoRef.current = undo;

  const remove = useCallback(
    (gone: string[], name?: string, message?: string): boolean => {
      const snapshot = removeWithUndo(gone);
      if (!snapshot) return false;
      dismiss();
      const toastId = showRemoved(snapshot.removed.length, name, message, () => undoRef.current(), () => {
        if (pending.current?.toastId === toastId) pending.current = null;
      });
      const dropped = new Set(snapshot.removed);
      pending.current = { snapshot, toastId, expected: snapshot.before.filter((p) => !dropped.has(p)) };
      return true;
    },
    [dismiss, removeWithUndo],
  );

  // Otra edición de la lista (añadir, quitar, reordenar, reintentar) invalida la instantánea: no se restaura un orden obsoleto (spec 4 §2.3).
  useEffect(() => {
    if (pending.current && !sameList(pending.current.expected, paths)) dismiss();
  }, [paths, dismiss]);

  // Una unión en marcha congela la lista: lo pendiente de deshacer ya no vale. Al salir del componente, tampoco.
  useEffect(() => {
    if (!idle) dismiss();
  }, [idle, dismiss]);
  useEffect(() => dismiss, [dismiss]);
  useUndoShortcut(() => pending.current !== null, () => undoRef.current());

  const removeDuplicates = useCallback(() => remove(duplicatePaths), [remove, duplicatePaths]);
  return { remove, removeDuplicates, undo };
}
