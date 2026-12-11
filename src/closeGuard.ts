import { useCallback, useEffect, useRef, useState } from "react";
import { destroyWindow, onCloseRequested } from "./api";

/** Cuánto se espera a que la unión cancelada termine antes de cerrar igualmente. */
export const CLOSE_WAIT_MS = 8000;

/**
 * Cierre de la ventana durante una unión (spec §13): se detiene y se pregunta. «Seguir uniendo» no cambia nada;
 * «Cancelar y cerrar» pide cancelar la unión (los lotes ya sellados se conservan y los originales no se tocan), espera a
 * que termine el lote en curso y cierra. Con la unión parada, cerrar es inmediato.
 */
export function useCloseGuard(running: boolean, cancel: () => Promise<boolean>) {
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const runningRef = useRef(running);
  runningRef.current = running;

  useEffect(() => {
    let gone = false;
    let un: (() => void) | undefined;
    void onCloseRequested(() => {
      if (!runningRef.current) return false;
      setAsking(true);
      return true;
    }).then((f) => (gone ? f() : (un = f)));
    return () => {
      gone = true;
      un?.();
    };
  }, []);

  const keepRunning = useCallback(() => setAsking(false), []);
  const cancelAndClose = useCallback(async () => {
    setAsking(false);
    setClosing(true);
    await cancel();
  }, [cancel]);

  useEffect(() => {
    if (!closing) return;
    if (!running) {
      void destroyWindow();
      return;
    }
    const t = setTimeout(() => void destroyWindow(), CLOSE_WAIT_MS);
    return () => clearTimeout(t);
  }, [closing, running]);

  return { asking, setAsking, keepRunning, cancelAndClose, closing };
}
