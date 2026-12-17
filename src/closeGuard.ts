import { useCallback, useEffect, useRef, useState } from "react";
import { destroyWindow, onCloseRequested, onTrayExitRequested } from "./api";

/** Cuánto se espera a que la unión cancelada termine antes de cerrar igualmente. */
export const CLOSE_WAIT_MS = 8000;

/**
 * Cierre de la ventana durante una unión (spec §13): se detiene y se pregunta. «Seguir uniendo» no cambia nada;
 * «Cancelar y cerrar» pide cancelar la unión (los lotes ya sellados se conservan y los originales no se tocan), espera a
 * que termine el lote en curso y cierra. Con la unión parada, cerrar es inmediato.
 *
 * Bandeja: con `hideToTray` (ajuste encendido e icono creado) la X no cierra ni pregunta: Rust oculta la ventana a la bandeja y la
 * unión sigue. «Salir» del menú del icono, con una unión en curso, llega como evento y abre la MISMA pregunta de cierre.
 *
 * Carpeta vigilada (spec G §4): con la vigilancia activa también se pregunta antes de cerrar («Hay una vigilancia activa»); cerrar la
 * detiene (`cancel` la para) y, sin unión en curso, la ventana se cierra en seguida.
 */
export function useCloseGuard(running: boolean, cancel: () => Promise<boolean>, hideToTray = false, watching = false) {
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const runningRef = useRef(running);
  runningRef.current = running;
  const hideRef = useRef(hideToTray);
  hideRef.current = hideToTray;
  const watchingRef = useRef(watching);
  watchingRef.current = watching;

  useEffect(() => {
    let gone = false;
    let un: (() => void) | undefined;
    void onCloseRequested(() => {
      // Rust oculta la ventana; aquí solo se evita que la interfaz la destruya.
      if (hideRef.current) return true;
      if (!runningRef.current && !watchingRef.current) return false;
      setAsking(true);
      return true;
    }).then((f) => (gone ? f() : (un = f)));
    return () => {
      gone = true;
      un?.();
    };
  }, []);

  useEffect(() => {
    let gone = false;
    let un: (() => void) | undefined;
    void onTrayExitRequested(() => {
      // Rust ya vio la unión en curso; si terminó entre medias, no hay nada que proteger.
      if (runningRef.current || watchingRef.current) setAsking(true);
      else void destroyWindow();
    })
      .then((f) => (gone ? f() : (un = f)))
      .catch(() => undefined);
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
