import { useCallback, useState } from "react";
import { pickFolder } from "./api";
import { BatchView } from "./BatchView";
import { DocsView } from "./DocsView";
import { useBatch } from "./hooks";
import { MenuButton } from "./MenuButton";
import { shortcutsFor } from "./navigation";
import { Onboarding } from "./Onboarding";
import { useShortcuts } from "./shortcuts";
import { AppSidebar, type View } from "./Sidebar";
import { useAppSettings } from "./useAppSettings";
import { useSample } from "./useSample";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

/** Bienvenida de primera vez (o pedida desde la ayuda); al terminar se guarda onboarded=true. */
function useWelcome(opts: { ready: boolean; onboarded: boolean; markDone: () => void; trySample: () => Promise<void> }) {
  const [forced, setForced] = useState(false);
  const finish = (tryExample: boolean) => {
    opts.markDone();
    setForced(false);
    if (tryExample) void opts.trySample();
  };
  return { show: forced || (opts.ready && !opts.onboarded), showAgain: () => setForced(true), finish };
}

export default function App() {
  const { settings, ready, update, patch } = useAppSettings();
  const [view, setView] = useState<View>("batch");
  // La barra lateral arranca plegada a íconos; se despliega con el botón del encabezado o con Ctrl B.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const batch = useBatch(settings);
  const goToBatch = useCallback(() => setView("batch"), []);
  const trySample = useSample({ destination: settings.destination, updateSettings: patch, batch, goToBatch });
  const welcome = useWelcome({ ready, onboarded: settings.onboarded, markDone: () => patch({ onboarded: true }), trySample });
  useShortcuts(shortcutsFor(setView));

  if (!ready) return null;
  const pickDestination = async () => {
    const dir = await pickFolder();
    if (dir) patch({ destination: dir });
  };
  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen} className="h-svh min-h-0">
      <AppSidebar view={view} onNavigate={setView} running={batch.phase === "running"} />
      {/* El contenedor de la vista es quien desplaza: la barra inferior de BatchView se pega a él (sticky). */}
      <SidebarInset className="min-h-0 overflow-hidden border bg-card">
        <div
          key={view}
          className={`flex min-h-0 flex-1 animate-rise flex-col motion-reduce:animate-none ${view === "docs" ? "overflow-hidden" : "overflow-x-hidden overflow-y-auto"}`}
        >
          {view === "batch" && <BatchView batch={batch} settings={settings} onSettings={update} menuButton={<MenuButton />} />}
          {view === "docs" && <DocsView leading={<MenuButton />} onShowWelcome={welcome.showAgain} onTrySample={trySample} />}
        </div>
      </SidebarInset>
      {welcome.show && <Onboarding open destination={settings.destination} onPickDestination={pickDestination} onFinish={welcome.finish} />}
    </SidebarProvider>
  );
}
