import { useEffect, useState } from "react";
import { api } from "./api";
import { BatchView } from "./BatchView";
import { useBatch } from "./hooks";
import { sanitizeSettings, applySettingsEdit } from "./settings";
import { DEFAULT_SETTINGS, type Settings } from "./types";

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api
      .loadStore<Settings>("settings")
      .then((s) => setSettings(sanitizeSettings(s)))
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);
  // Nunca se aplica ni se guarda una edición que deje sin ningún límite.
  const update = (edit: Settings) => {
    const s = applySettingsEdit(settings, edit);
    setSettings(s);
    api.saveStore("settings", s).catch(() => undefined);
  };
  const batch = useBatch(settings);
  if (!ready) return null;
  return (
    <main className="h-svh overflow-x-hidden overflow-y-auto bg-background text-foreground">
      <BatchView batch={batch} settings={settings} onSettings={update} />
    </main>
  );
}
