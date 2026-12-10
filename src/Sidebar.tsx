import { BookOpen, FolderInput, History, Merge, Tags } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";

export type View = "batch" | "docs" | "profiles" | "history";

interface Props {
  view: View;
  onNavigate: (view: View) => void;
  running: boolean;
}

/** Secciones en el mismo orden que Ctrl+1 a Ctrl+4 (ver navigation.ts). */
const ITEMS: { id: View; label: string; icon: typeof FolderInput; keys: string }[] = [
  { id: "batch", label: "Lotes", icon: FolderInput, keys: "Ctrl 1" },
  { id: "docs", label: "Ayuda", icon: BookOpen, keys: "Ctrl 2" },
  { id: "profiles", label: "Perfiles", icon: Tags, keys: "Ctrl 3" },
  { id: "history", label: "Historial", icon: History, keys: "Ctrl 4" },
];

function Brand() {
  return (
    <div className="flex items-center gap-3 px-1 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-primary text-primary-foreground ring-1 ring-border group-data-[collapsible=icon]:size-8" aria-hidden>
        <Merge className="size-5" />
      </span>
      <div className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <strong className="block truncate font-semibold">Vali-PDF-Batcher</strong>
        <span className="text-xs text-muted-foreground">Unir PDFs en lotes</span>
      </div>
    </div>
  );
}

const ITEM_CLASS =
  "data-active:ring-1 data-active:ring-border data-active:[&>svg]:text-primary group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&>span]:hidden";

function NavItem({ item, active, onGo }: { item: (typeof ITEMS)[number]; active: boolean; onGo: (id: View) => void }) {
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton size="lg" isActive={active} tooltip={`${item.label} · ${item.keys}`} onClick={() => onGo(item.id)} className={ITEM_CLASS}>
        <Icon />
        <span>{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function Status({ running }: { running: boolean }) {
  return (
    <p className="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
      {running ? (
        <span className="inline-flex items-center gap-2">
          <span className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" aria-hidden />
          Uniendo…
        </span>
      ) : (
        "Versión 0.1"
      )}
    </p>
  );
}

export function AppSidebar({ view, onNavigate, running }: Props) {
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
        <SidebarGroup>
          <SidebarMenu>
            {ITEMS.map((item) => (
              <NavItem key={item.id} item={item} active={view === item.id} onGo={go} />
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <Status running={running} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
