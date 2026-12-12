import { useCallback, useMemo, useState } from "react";

/** Estado del panel de duplicados que comparten la pantalla de lotes, la paleta de comandos y el atajo. */
export interface DupePanel {
  open: boolean;
  /** Documento desde el que se abrió (su grupo se resalta), o null. */
  target: string | null;
  show: (path?: string | null) => void;
  setOpen: (open: boolean) => void;
}

export function useDupePanel(): DupePanel {
  const [state, setState] = useState<{ open: boolean; target: string | null }>({ open: false, target: null });
  const show = useCallback((path?: string | null) => setState({ open: true, target: path ?? null }), []);
  const setOpen = useCallback((open: boolean) => setState((s) => ({ ...s, open })), []);
  return useMemo(() => ({ ...state, show, setOpen }), [state, show, setOpen]);
}
