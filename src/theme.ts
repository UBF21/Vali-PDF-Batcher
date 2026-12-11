import { useEffect } from "react";
import { useTheme as useNextTheme } from "next-themes";
import type { ThemeMode } from "./types";

/** Clave con la que next-themes recuerda la elección (la deja ya aplicada antes del primer pintado). */
const NEXT_THEMES_KEY = "theme";

/**
 * Migra una sola vez el tema guardado antes en los ajustes (`settings.theme`) a next-themes y lo
 * borra de los ajustes. Si next-themes ya tiene una elección propia, esa manda.
 */
export function useLegacyThemeMigration(legacy: ThemeMode, ready: boolean, clear: () => void) {
  const { setTheme } = useNextTheme();
  useEffect(() => {
    if (!ready || legacy === "system") return;
    let has = false;
    try {
      has = window.localStorage.getItem(NEXT_THEMES_KEY) !== null;
    } catch {
      /* sin almacenamiento: se aplica la elección vieja igualmente */
    }
    if (!has) setTheme(legacy);
    clear();
  }, [ready, legacy, setTheme, clear]);
}
