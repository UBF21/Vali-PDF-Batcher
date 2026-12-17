import i18next from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pickFolder } from "./api";
import { CommandPalette } from "./CommandPalette";
import { useCloseGuard } from "./closeGuard";
import { notifyFinished } from "./notify";
import type { Finished } from "./types";
import type { RunInfo } from "./hooks";
import { ConfirmDialog } from "./ConfirmDialog";
import { OverwriteDialog } from "./OverwriteDialog";
import { SpaceDialog } from "./SpaceDialog";
import { EncryptDialog } from "./EncryptDialog";
import { useLinksNotice } from "./useLinksNotice";
import { useLaunchRequest } from "./useLaunchRequest";
import { LaunchNotice } from "./LaunchNotice";
import { DestinationHintContext } from "./destinationHint";
import { useDefaultDestination } from "./useDefaultDestination";
import { useBatch } from "./hooks";
import { MenuButton } from "./MenuButton";
import { shortcutsFor } from "./navigation";
import { Onboarding } from "./Onboarding";
import { paletteCommands } from "./paletteCommands";
import { rulesOf, sameRules } from "./profiles";
import type { PanelProfiles } from "./RulesPanel";
import { useShortcuts } from "./shortcuts";
import { useDupePanel } from "./duplicates/useDupePanel";
import { useLegacyThemeMigration } from "./theme";
import { useTheme } from "next-themes";
import { AppSidebar, type View } from "./Sidebar";
import { useAppSettings } from "./useAppSettings";
import { useTraySync } from "./useTraySync";
import { useApplyProfile } from "./useApplyProfile";
import { useHistory } from "./useHistory";
import { useProfiles } from "./useProfiles";
import { useLocale } from "./i18n/useLocale";
import { useRunRecorder } from "./useRunRecorder";
import { useSample } from "./useSample";
import { ViewSwitch } from "./ViewSwitch";
import { useWatch } from "./watch/useWatch";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

const SIDEBAR_KEY = "vali.sidebar";
/** Estado recordado de la barra lateral (plegada por defecto); lectura síncrona para que aparezca ya en su sitio. */
function readSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Bienvenida de primera vez (o pedida desde la ayuda); al terminar se guarda onboarded=true. `suppressed`: la app se abrió con
 * documentos desde otra aplicación (o aún no se sabe): la persona ya sabe qué quiere y la bienvenida automática no aparece (spec E §3.1).
 */
function useWelcome(opts: { ready: boolean; onboarded: boolean; suppressed: boolean; markDone: () => void; trySample: () => Promise<void> }) {
  const [forced, setForced] = useState(false);
  const finish = (tryExample: boolean) => {
    opts.markDone();
    setForced(false);
    if (tryExample) void opts.trySample();
  };
  return { show: forced || (opts.ready && !opts.onboarded && !opts.suppressed), showAgain: () => setForced(true), finish };
}

/** Textos de la pregunta al cerrar: los de la unión en curso o, si solo se vigila, los de la carpeta vigilada. */
function closeTexts(merging: boolean) {
  const t = i18next.t.bind(i18next);
  return merging
    ? { title: t("app.closeTitle"), description: t("app.closeDesc"), keep: t("app.closeKeep"), confirm: t("app.closeConfirm") }
    : { title: t("watch.close.title"), description: t("watch.close.desc"), keep: t("watch.close.keep"), confirm: t("watch.close.confirm") };
}

export default function App() {
  const { t, locale } = useLocale();
  const { settings, ready, update, patch } = useAppSettings();
  const [view, setView] = useState<View>("batch");
  // El estado de la barra se lee de forma síncrona antes del primer render (sin salto al cargar) y se recuerda.
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const changeSidebar = useCallback((open: boolean) => {
    setSidebarOpen(open);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, open ? "1" : "0");
    } catch {
      /* sin almacenamiento: el estado solo dura la sesión */
    }
  }, []);
  // Las transiciones solo se habilitan tras el primer pintado de la interfaz lista (ver index.css).
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let id2 = 0;
    const id1 = requestAnimationFrame(() => {
      id2 = requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      cancelAnimationFrame(id1);
      cancelAnimationFrame(id2);
    };
  }, [ready]);
  const profiles = useProfiles();
  const history = useHistory();
  const record = useRunRecorder(profiles, history);
  // Al terminar una unión: al historial y, con la ventana sin el foco, una notificación de Windows (spec §5.20).
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onRunFinished = useCallback(
    (f: Finished, run: RunInfo) => {
      record(f, run);
      // Una corrida que selló al menos un lote deja su carpeta como la última usada (P2).
      if (f.results.some((r) => r.status === "sealed") && run.settings.destination) patch({ lastDestination: run.settings.destination });
      void notifyFinished(f, { enabled: settingsRef.current.notifyOnFinish, focused: document.hasFocus(), leftOutCount: run.leftOut.length });
    },
    [record, patch],
  );
  const batch = useBatch(settings, onRunFinished);
  const hideToTray = useTraySync(ready, settings.keepInTray, locale);
  // Carpeta vigilada (spec G): une sola con su perfil y lo anota en el Historial como «Automática».
  const watch = useWatch({ ready, settings, profiles: profiles.all, record: history.add });
  const { stop: stopWatch } = watch;
  // Cerrar con una unión (manual o automática) o con la vigilancia activa pregunta antes; confirmar detiene ambas.
  const cancelAll = useCallback(async () => {
    await stopWatch();
    return batch.cancel();
  }, [stopWatch, batch.cancel]);
  const closeGuard = useCloseGuard(batch.phase === "running" || watch.autoRunning, cancelAll, hideToTray, watch.active);
  useLinksNotice();
  const goToBatch = useCallback(() => setView("batch"), []);
  const apply = useApplyProfile({ settings, update, profiles, batch, goToBatch });
  const trySample = useSample({ destination: settings.destination, updateSettings: patch, batch, goToBatch });
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Revisar duplicados (paleta y Ctrl+Mayús+D): solo hay algo que revisar si hay grupos y la lista es editable.
  const dupes = useDupePanel();
  const canReview = batch.duplicateGroups.length > 0 && batch.phase === "idle";
  const reviewDupes = useCallback(() => {
    setView("batch");
    dupes.show();
  }, [dupes]);
  const reviewRef = useRef({ canReview, reviewDupes });
  reviewRef.current = { canReview, reviewDupes };
  const shortcuts = useMemo(
    () => ({ ...shortcutsFor(setView), "ctrl+k": () => setPaletteOpen((o) => !o), "ctrl+shift+d": () => reviewRef.current.canReview && reviewRef.current.reviewDupes() }),
    [],
  );
  useShortcuts(shortcuts);
  const { setTheme } = useTheme();
  const clearLegacyTheme = useCallback(() => patch({ theme: "system" }), [patch]);
  useLegacyThemeMigration(settings.theme, ready, clearLegacyTheme);
  // Sin carpeta de destino elegida, se propone una (spec §5.4 y spec I §3.2): «Unidos» junto a los PDFs, la última carpeta usada o el ancestro común.
  const destinationHint = useDefaultDestination({ ready, destination: settings.destination, lastDestination: settings.lastDestination, paths: batch.paths, patch });
  const rules = useMemo(() => rulesOf(settings), [settings]);
  const panelProfiles: PanelProfiles = {
    options: profiles.all.map((p) => ({ id: p.id, name: p.name })),
    activeId: profiles.active.id,
    modified: !sameRules(profiles.active.rules, rules),
    baseRules: profiles.active.rules,
    onApply: apply.request,
  };
  // Archivos recibidos por la línea de órdenes o desde otra ejecución (spec E): se añaden como al soltarlos; nunca se une solo.
  const launch = useLaunchRequest({
    ready,
    batch,
    settings,
    patch,
    profiles: profiles.all,
    rulesModified: panelProfiles.modified,
    applyProfile: apply.request,
    goToBatch,
  });
  const welcome = useWelcome({ ready, onboarded: settings.onboarded, suppressed: !launch.checked || launch.startedWithPaths, markDone: () => patch({ onboarded: true }), trySample });

  if (!ready) return null;
  const pickDestination = async () => {
    const dir = await pickFolder();
    if (dir) patch({ destination: dir, lastDestination: dir });
  };
  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={changeSidebar} data-settled={settled ? "" : undefined} className="h-svh min-h-0">
      <AppSidebar
        view={view}
        onNavigate={setView}
        running={batch.phase === "running"}
        historyCount={history.entries.length}
        watching={watch.active ? { folder: watch.state?.folder || watch.data.config.folder, onStop: () => void watch.stop() } : null}
      />
      {/* El contenedor de la vista es quien desplaza: la barra inferior de BatchView se pega a él (sticky). */}
      <SidebarInset className="min-h-0 min-w-0 overflow-hidden border bg-card">
        <LaunchNotice count={launch.queued?.paths.length ?? 0} running={batch.phase === "running"} onAdd={launch.addQueued} onDismiss={launch.dismissQueued} />
        <div
          key={view}
          className={`flex min-h-0 flex-1 flex-col overflow-hidden ${settled ? "animate-fade-in motion-reduce:animate-none" : ""}`}
        >
          <DestinationHintContext.Provider value={destinationHint}>
          <ViewSwitch
            view={view}
            batch={batch}
            settings={settings}
            onSettings={update}
            onPatch={patch}
            profiles={profiles}
            panelProfiles={panelProfiles}
            rules={rules}
            onApplyProfile={apply.request}
            history={history}
            menu={<MenuButton />}
            onShowWelcome={welcome.showAgain}
            onTrySample={trySample}
            dupes={dupes}
            watch={watch}
            onOpenPending={(paths) => {
              setView("batch");
              void batch.addPaths(paths);
            }}
            onShowHistory={() => setView("history")}
          />
          </DestinationHintContext.Provider>
        </div>
      </SidebarInset>
      <ConfirmDialog
        open={apply.pending !== null}
        onOpenChange={(open) => !open && apply.cancel()}
        title={t("app.applyTitle", { name: apply.pending?.name ?? "" })}
        description={t("app.applyDesc", { count: apply.pending?.docs ?? 0 })}
        keep={t("common.cancel")}
        confirm={t("app.applyConfirm")}
        destructive={false}
        onConfirm={apply.confirm}
      />
      <OverwriteDialog files={batch.overwriteAsk} onCancel={batch.cancelOverwrite} onConfirm={batch.confirmOverwrite} />
      <SpaceDialog check={batch.spaceAsk} onCancel={batch.cancelSpace} onConfirm={batch.confirmSpace} />
      <EncryptDialog open={batch.encryptAsk} onCancel={batch.cancelEncrypt} onConfirm={batch.confirmEncrypt} />
      <ConfirmDialog
        open={closeGuard.asking}
        onOpenChange={(open) => !open && closeGuard.keepRunning()}
        {...closeTexts(batch.phase === "running" || watch.autoRunning)}
        onConfirm={() => void closeGuard.cancelAndClose()}
      />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={paletteCommands({
          navigate: setView,
          onTheme: setTheme,
          toggleSidebar: () => changeSidebar(!sidebarOpen),
          addPaths: (paths) => {
            setView("batch");
            void batch.addPaths(paths);
          },
          showWelcome: welcome.showAgain,
          onLanguage: (language) => patch({ language }),
          onReviewDuplicates: canReview ? reviewDupes : undefined,
        })}
      />
      {welcome.show && <Onboarding open destination={settings.destination} onPickDestination={pickDestination} onFinish={welcome.finish} />}
    </SidebarProvider>
  );
}
