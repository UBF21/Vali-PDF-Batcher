import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { applyLanguagePref } from "./i18n";
import { applySettingsEdit, sanitizeSettings } from "./settings";
import { DEFAULT_SETTINGS, type Settings } from "./types";

/** Ajustes persistentes: carga al iniciar, guarda en cada cambio y nunca acepta una edición sin ningún límite. */
export function useAppSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  // Última versión aplicada: dos cambios seguidos en el mismo instante (p. ej. cerrar la bienvenida y fijar el
  // destino del ejemplo) parten de lo último aplicado, no de lo que se pintó la vez anterior.
  const latest = useRef(DEFAULT_SETTINGS);

  useEffect(() => {
    api
      .loadStore<Settings>("settings")
      .then((s) => {
        latest.current = sanitizeSettings(s);
        // El idioma se aplica ANTES de que `ready` pase a true: App no pinta hasta entonces, así no hay destello del idioma equivocado.
        applyLanguagePref(latest.current.language);
        setSettings(latest.current);
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);

  const update = useCallback((edit: Settings) => {
    const s = applySettingsEdit(latest.current, edit);
    if (s.language !== latest.current.language) applyLanguagePref(s.language);
    latest.current = s;
    setSettings(s);
    api.saveStore("settings", s).catch(() => undefined);
  }, []);
  const patch = useCallback((p: Partial<Settings>) => update({ ...latest.current, ...p }), [update]);
  return { settings, ready, update, patch };
}
