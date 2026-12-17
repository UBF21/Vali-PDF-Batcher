import type { ReactNode } from "react";
import { BatchView } from "./BatchView";
import { DocsView } from "./DocsView";
import { HistoryView } from "./HistoryView";
import { SettingsView } from "./SettingsView";
import type { Batch } from "./hooks";
import type { DupePanel } from "./duplicates/useDupePanel";
import type { ProfileRules } from "./profiles";
import { ProfilesView } from "./ProfilesView";
import type { PanelProfiles } from "./RulesPanel";
import type { View } from "./Sidebar";
import type { Settings } from "./types";
import type { History } from "./useHistory";
import type { Profiles } from "./useProfiles";
import type { Watch } from "./watch/useWatch";
import { WatchView } from "./watch/WatchView";

interface Props {
  view: View;
  batch: Batch;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onPatch: (patch: Partial<Settings>) => void;
  profiles: Profiles;
  panelProfiles: PanelProfiles;
  rules: ProfileRules;
  onApplyProfile: (id: string) => void;
  history: History;
  menu: ReactNode;
  onShowWelcome: () => void;
  onTrySample: () => void;
  dupes: DupePanel;
  watch: Watch;
  /** Carga en Lotes los PDFs pendientes de la vigilancia. */
  onOpenPending: (paths: string[]) => void;
  onShowHistory: () => void;
}

/** La vista de la sección elegida en la barra lateral. */
export function ViewSwitch(p: Props) {
  switch (p.view) {
    case "batch":
      return <BatchView batch={p.batch} settings={p.settings} onSettings={p.onSettings} menuButton={p.menu} profiles={p.panelProfiles} dupes={p.dupes} />;
    case "docs":
      return <DocsView leading={p.menu} onShowWelcome={p.onShowWelcome} onTrySample={p.onTrySample} />;
    case "settings":
      return <SettingsView settings={p.settings} onPatch={p.onPatch} history={p.history} onShowWelcome={p.onShowWelcome} leading={p.menu} />;
    case "profiles":
      return <ProfilesView profiles={p.profiles} current={p.rules} running={p.batch.phase === "running"} onApply={p.onApplyProfile} leading={p.menu} />;
    case "watch":
      return <WatchView watch={p.watch} profiles={p.profiles.all.map((x) => ({ id: x.id, name: x.name }))} onOpenPending={p.onOpenPending} onShowHistory={p.onShowHistory} leading={p.menu} />;
    case "history":
      return (
        <HistoryView
          entries={p.history.entries}
          limit={p.history.limit}
          issue={p.history.issue}
          onRemove={p.history.remove}
          onClear={p.history.clear}
          onSetLimit={p.history.setLimit}
          leading={p.menu}
        />
      );
  }
}
