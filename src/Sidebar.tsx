import { BookOpen, Eye, FolderInput, History, Merge, Settings, Tags } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Kbd } from "@/components/ui/kbd";
import { useLocale } from "./i18n/useLocale";
import { ThemeMenu } from "./ThemeMenu";
import { WatchIndicator } from "./watch/WatchIndicator";

export type View = "batch" | "docs" | "profiles" | "history" | "settings" | "watch";

interface Props {
  view: View;
  onNavigate: (view: View) => void;
  running: boolean;
  /** Ejecuciones guardadas en el historial; la insignia solo aparece si hay alguna. */
  historyCount?: number;
  /** Carpeta vigilada activa: indicador permanente con «Detener» (spec G). */
  watching?: { folder: string; onStop: () => void } | null;
}

interface Item {
  id: View;
  label: "nav.batch" | "nav.docs" | "nav.profiles" | "nav.history" | "nav.settings" | "nav.watch";
  icon: typeof FolderInput;
  keys: string;
}

/** Los atajos Ctrl+1 a Ctrl+6 siguen el orden de navigation.ts (Lotes, Ayuda, Perfiles, Historial, Ajustes, Vigilancia). */
const BATCH: Item = { id: "batch", label: "nav.batch", icon: FolderInput, keys: "Ctrl 1" };
const DOCS: Item = { id: "docs", label: "nav.docs", icon: BookOpen, keys: "Ctrl 2" };
const PROFILES: Item = { id: "profiles", label: "nav.profiles", icon: Tags, keys: "Ctrl 3" };
const HISTORY: Item = { id: "history", label: "nav.history", icon: History, keys: "Ctrl 4" };
/** Vigilancia (spec G): entre Perfiles/Historial y Ajustes en la barra; Ctrl+6 para no mover el atajo de Ajustes. */
const WATCH: Item = { id: "watch", label: "nav.watch", icon: Eye, keys: "Ctrl 6" };

const SETTINGS: Item = { id: "settings", label: "nav.settings", icon: Settings, keys: "Ctrl 5" };

function Brand() {
  const { t } = useLocale();
  return (
    <div className="flex items-center gap-3 px-1 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-primary text-primary-foreground ring-1 ring-border group-data-[collapsible=icon]:size-10" aria-hidden>
        <Merge className="size-5" />
      </span>
      <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <strong className="block truncate font-semibold">Vali-PDF-Batcher</strong>
        <span className="text-xs text-muted-foreground">{t("sidebar.tagline")}</span>
      </div>
    </div>
  );
}

const ITEM_CLASS =
  "relative data-active:bg-primary/10 data-active:text-foreground data-active:[&>svg]:text-primary data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:left-0 data-active:before:w-[3px] data-active:before:rounded-full data-active:before:bg-primary group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>span]:hidden";

function NavItem({ item, active, count, onGo }: { item: Item; active: boolean; count?: number; onGo: (id: View) => void }) {
  const { t } = useLocale();
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        size="lg"
        isActive={active}
        aria-current={active ? "page" : undefined}
        tooltip={{ children: `${t(item.label)} · ${item.keys}` }}
        onClick={() => onGo(item.id)}
        className={ITEM_CLASS}
      >
        <Icon />
        <span className="flex-1">{t(item.label)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {count != null && count > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-md bg-muted px-1 text-xs font-medium text-muted-foreground tabular-nums" aria-label={t("sidebar.saved", { count })}>
              {count}
            </span>
          )}
          <Kbd aria-hidden>{item.keys}</Kbd>
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function Group({ label, items, view, counts, onGo }: { label: string; items: Item[]; view: View; counts?: Partial<Record<View, number>>; onGo: (id: View) => void }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => (
          <NavItem key={item.id} item={item} active={view === item.id} count={counts?.[item.id]} onGo={onGo} />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function Status({ running }: { running: boolean }) {
  const { t } = useLocale();
  return (
    <p className="flex items-center justify-between gap-2 px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
      {running ? (
        <span className="inline-flex items-center gap-2">
          <span className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" aria-hidden />
          {t("sidebar.merging")}
        </span>
      ) : (
        <span>{t("sidebar.version")}</span>
      )}
      <span className="inline-flex items-center gap-1">
        {t("sidebar.palette")} <Kbd aria-hidden>Ctrl K</Kbd>
      </span>
    </p>
  );
}

export function AppSidebar({ view, onNavigate, running, historyCount, watching }: Props) {
  const { t } = useLocale();
  const { isMobile, setOpenMobile } = useSidebar();
  // En ventanas angostas el menú es un panel que tapa la pantalla: se cierra al elegir una sección.
  const go = (id: View) => {
    onNavigate(id);
    if (isMobile) setOpenMobile(false);
  };
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <Brand />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("sidebar.sections")}>
          <Group label={t("sidebar.groupWork")} items={[BATCH, PROFILES, HISTORY, WATCH]} view={view} counts={{ history: historyCount }} onGo={go} />
          <Group label={t("sidebar.groupSupport")} items={[SETTINGS, DOCS]} view={view} onGo={go} />
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <WatchIndicator active={!!watching} folder={watching?.folder ?? ""} onStop={() => watching?.onStop()} onOpen={() => go("watch")} />
        <ThemeMenu />
        <Status running={running} />
      </SidebarFooter>
    </Sidebar>
  );
}
