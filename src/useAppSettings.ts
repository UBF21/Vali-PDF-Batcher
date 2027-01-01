import i18next from "i18next";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { describeError } from "./errors";
import { applyLanguagePref } from "./i18n";
import { applySettingsEdit, sanitizeSettings } from "./settings";
import { guardedSave } from "./storeBackup";
import { DEFAULT_SETTINGS, type Settings } from "./types";
import type { StoreIssue } from "./versioned";

/** Ajustes persistentes: carga al iniciar, guarda en cada cambio y nunca acepta una edición sin ningún límite. */
export function useAppSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  // Última versión aplicada: dos cambios seguidos en el mismo instante (p. ej. cerrar la bienvenida y fijar el
  // destino del ejemplo) parten de lo último aplicado, no de lo que se pintó la vez anterior.
  const latest = useRef(DEFAULT_SETTINGS);
  // Si el archivo no se pudo leer, el primer guardado parte de una copia del original.
  const issue = useRef<StoreIssue>(null);

  useEffect(() => {
    api
      .loadStore<Settings>("settings")
      .then(async (s) => {
        latest.current = sanitizeSettings(s);
        // El idioma se aplica ANTES de que `ready` pase a true: App no pinta hasta entonces, así no hay destello del idioma equivocado.
        await applyLanguagePref(latest.current.language).catch(() => undefined);
        setSettings(latest.current);
      })
      .catch((e) => {
        issue.current = "corrupt";
        console.error("[settings] could not read settings.json:", e);
        toast.error(i18next.t("app.settingsUnreadable", { error: describeError(e) }));
      })
      .finally(() => setReady(true));
  }, []);

  const update = useCallback((edit: Settings) => {
    const s = applySettingsEdit(latest.current, edit);
    if (s.language !== latest.current.language) {
      // Se descarga el catálogo si falta y, al llegar, se aplica la preferencia VIGENTE (no la de una elección anterior ya superada).
      void applyLanguagePref(s.language).then(() => applyLanguagePref(latest.current.language)).catch(() => undefined);
    }
    latest.current = s;
    setSettings(s);
    guardedSave("settings", issue.current, () => api.saveStore("settings", s)).catch((e) =>
      toast.error(i18next.t("app.saveFailed", { what: i18next.t("data.storeSettings"), error: describeError(e) })),
    );
  }, []);
  const patch = useCallback((p: Partial<Settings>) => update({ ...latest.current, ...p }), [update]);
  return { settings, ready, update, patch };
}
