/** ¿Es un campo donde el menú nativo (cortar, copiar, pegar) sí hace falta? */
export const isTextField = (el: Element | null): boolean => el?.closest("input, textarea, [contenteditable='true']") != null;

/** Decide si se suprime el menú nativo de WebView2 (Recargar, Inspeccionar…) para este clic derecho. */
export function shouldSuppress(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (isTextField(el)) return false;
  // Las zonas con menú propio (Radix) gestionan su evento.
  return el?.closest("[data-context-menu]") == null;
}

/**
 * En producción el clic derecho no debe abrir el menú de WebView2: ni siquiera donde la aplicación no tiene menú propio. Solo se
 * respetan los campos de texto y las zonas con su propio menú. En desarrollo no se suprime (para poder inspeccionar).
 * Devuelve la función que lo deshace.
 */
export function suppressNativeContextMenu(enabled: boolean = import.meta.env.PROD, root: Document = document): () => void {
  if (!enabled) return () => undefined;
  const onContextMenu = (e: MouseEvent) => {
    if (shouldSuppress(e.target)) e.preventDefault();
  };
  root.addEventListener("contextmenu", onContextMenu, true);
  return () => root.removeEventListener("contextmenu", onContextMenu, true);
}
