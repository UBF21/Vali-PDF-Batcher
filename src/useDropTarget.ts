import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";

/** Archivos o carpetas soltados sobre la ventana (requiere ventana Tauri). */
export function useDropTarget(onPaths: (p: string[]) => void) {
  const [over, setOver] = useState(false);
  const handler = useRef(onPaths);
  useEffect(() => {
    handler.current = onPaths;
  }, [onPaths]);
  useEffect(() => {
    let cancelled = false;
    let un: (() => void) | undefined;
    try {
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const t = e.payload.type;
          if (t === "enter" || t === "over") setOver(true);
          else if (t === "leave") setOver(false);
          else if (t === "drop") {
            setOver(false);
            handler.current(e.payload.paths);
          }
        })
        .then((f) => (cancelled ? f() : (un = f)))
        .catch((e) => console.error("[drag-drop] could not register the drop target:", e));
    } catch {
      // Fuera de una ventana Tauri (p. ej. pnpm dev en el navegador).
    }
    return () => {
      cancelled = true;
      un?.();
    };
  }, []);
  return over;
}
