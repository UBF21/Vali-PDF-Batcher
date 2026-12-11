import { useEffect, useRef } from "react";

/** Ruta completa de unidad local: «C:\…» o «C:/…». Las relativas, las de red y las URL no entran. */
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

/** Rutas de un texto pegado: una por línea, sin comillas ni espacios sobrantes, solo completas y sin repetir. */
export function parsePastedPaths(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^"(.*)"$/, "$1").trim())
    .filter((l) => DRIVE_PATH.test(l));
  return Array.from(new Set(lines));
}

const isEditable = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Pegar (Ctrl+V) rutas copiadas desde el Explorador agrega esos archivos o carpetas, salvo dentro de un campo de texto. */
export function usePastedPaths(onPaths: (paths: string[]) => void) {
  const ref = useRef(onPaths);
  ref.current = onPaths;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      const paths = parsePastedPaths(e.clipboardData?.getData("text") ?? "");
      if (paths.length === 0) return;
      e.preventDefault();
      ref.current(paths);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);
}
