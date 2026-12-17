import { createPortal } from "react-dom";
import type { DragState, Line } from "./useRowDrag";

/** Anuncio para el lector de pantalla (levantado, movido, cancelado). Siempre montado: una región viva que aparece de golpe no se lee. */
export function DragLive({ message }: { message: string }) {
  return (
    <div role="status" aria-live="assertive" aria-atomic="true" data-drag-live className="sr-only">
      {message}
    </div>
  );
}

/** Línea de inserción carmesí (2 px) donde caerá el bloque. Sin animación: con «reducir movimiento» solo aparece la línea. */
export function DropLine({ line }: { line: Line | null }) {
  if (!line) return null;
  return <div aria-hidden data-drop-line className="pointer-events-none absolute z-10 rounded-full bg-brand" style={{ left: line.x, top: line.y, width: line.w, height: line.h }} />;
}

/** Fila «fantasma» que acompaña al puntero: el nombre del documento (y cuántos más se mueven con él). */
export function DragGhost({ drag, name }: { drag: DragState | null; name: string }) {
  if (!drag || drag.mode !== "pointer") return null;
  const more = drag.moved.length - 1;
  return createPortal(
    <div
      aria-hidden
      data-drag-ghost
      className="pointer-events-none fixed z-50 max-w-72 truncate rounded-md border bg-card px-3 py-2 text-sm font-medium opacity-60 shadow-md"
      style={{ left: drag.x + 14, top: drag.y + 14 }}
    >
      {name}
      {more > 0 ? ` +${more}` : ""}
    </div>,
    document.body,
  );
}
