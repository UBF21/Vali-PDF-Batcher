import { useCallback, useMemo, useState } from "react";
import { pickFolder } from "./api";
import { ConfirmDialog } from "./ConfirmDialog";
import { useBatch } from "./hooks";
import { MenuButton } from "./MenuButton";
import { shortcutsFor } from "./navigation";
import { Onboarding } from "./Onboarding";
import { rulesOf, sameRules } from "./profiles";
import type { PanelProfiles } from "./RulesPanel";
import { useShortcuts } from "./shortcuts";
import { AppSidebar, type View } from "./Sidebar";
import { useAppSettings } from "./useAppSettings";
import { useApplyProfile } from "./useApplyProfile";
import { useHistory } from "./useHistory";
import { useProfiles } from "./useProfiles";
import { useRunRecorder } from "./useRunRecorder";
import { useSample } from "./useSample";
import { ViewSwitch } from "./ViewSwitch";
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
  const profiles = useProfiles();
  const history = useHistory();
  const batch = useBatch(settings, useRunRecorder(profiles, history));
  const goToBatch = useCallback(() => setView("batch"), []);
  const apply = useApplyProfile({ settings, update, profiles, batch, goToBatch });
  const trySample = useSample({ destination: settings.destination, updateSettings: patch, batch, goToBatch });
  const welcome = useWelcome({ ready, onboarded: settings.onboarded, markDone: () => patch({ onboarded: true }), trySample });
  useShortcuts(shortcutsFor(setView));
  const rules = useMemo(() => rulesOf(settings), [settings]);
  const panelProfiles: PanelProfiles = {
    options: profiles.all.map((p) => ({ id: p.id, name: p.name })),
    activeId: profiles.active.id,
    modified: !sameRules(profiles.active.rules, rules),
    onApply: apply.request,
  };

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
          className={`flex min-h-0 flex-1 animate-rise flex-col motion-reduce:animate-none ${view === "batch" ? "overflow-x-hidden overflow-y-auto" : "overflow-hidden"}`}
        >
          <ViewSwitch
            view={view}
            batch={batch}
            settings={settings}
            onSettings={update}
            profiles={profiles}
            panelProfiles={panelProfiles}
            rules={rules}
            onApplyProfile={apply.request}
            history={history}
            menu={<MenuButton />}
            onShowWelcome={welcome.showAgain}
            onTrySample={trySample}
          />
        </div>
      </SidebarInset>
      <ConfirmDialog
        open={apply.pending !== null}
        onOpenChange={(open) => !open && apply.cancel()}
        title={`¿Aplicar el perfil «${apply.pending?.name ?? ""}»?`}
        description={`Hay ${apply.pending?.docs ?? 0} ${apply.pending?.docs === 1 ? "documento cargado" : "documentos cargados"}: los lotes se recalcularán con las reglas del perfil. Tus archivos, el destino y las contraseñas escritas no cambian.`}
        keep="Cancelar"
        confirm="Aplicar perfil"
        destructive={false}
        onConfirm={apply.confirm}
      />
      {welcome.show && <Onboarding open destination={settings.destination} onPickDestination={pickDestination} onFinish={welcome.finish} />}
    </SidebarProvider>
  );
}
