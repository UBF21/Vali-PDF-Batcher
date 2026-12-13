import { Monitor, Moon, Palette, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";

interface ThemeOption {
  value: string;
  label: "theme.system" | "theme.light" | "theme.dark";
  description: "theme.systemDesc" | "theme.lightDesc" | "theme.darkDesc";
  icon: React.ComponentType<{ className?: string }>;
  /** Miniatura fija del tema: muestra cómo se verá, sin depender del tema activo. */
  swatch: string;
}

const OPTIONS: ThemeOption[] = [
  { value: "system", label: "theme.system", description: "theme.systemDesc", icon: Monitor, swatch: "bg-[linear-gradient(135deg,#f8fafc_50%,#0f172a_50%)] text-slate-500" },
  { value: "light", label: "theme.light", description: "theme.lightDesc", icon: Sun, swatch: "bg-[#f8fafc] text-amber-500" },
  { value: "dark", label: "theme.dark", description: "theme.darkDesc", icon: Moon, swatch: "bg-[#0f172a] text-sky-300" },
];

function Option({ option }: { option: ThemeOption }) {
  const { t } = useLocale();
  const Icon = option.icon;
  return (
    <DropdownMenuRadioItem value={option.value} className="gap-3 rounded-lg py-2 pr-9 pl-2">
      <span className={cn("grid h-9 w-12 shrink-0 place-items-center rounded-md border shadow-xs", option.swatch)}>
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="font-medium">{t(option.label)}</span>
        <span className="text-xs text-muted-foreground">{t(option.description)}</span>
      </span>
    </DropdownMenuRadioItem>
  );
}

/** Selector de apariencia del pie del menú lateral (Automático, Claro u Oscuro). */
export function ThemeMenu() {
  const { t } = useLocale();
  const { theme = "system", setTheme } = useTheme();
  const current = OPTIONS.find((o) => o.value === theme) ?? OPTIONS[0];
  const Icon = current.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={t("theme.appearance")} className="justify-start gap-2 text-muted-foreground group-data-[collapsible=icon]:size-10 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0">
          <Icon />
          <span className="group-data-[collapsible=icon]:hidden">{t("theme.appearance")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-72 p-1.5">
        <DropdownMenuLabel className="flex items-center gap-1.5">
          <Palette className="size-3.5" /> {t("theme.appearance")}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          {OPTIONS.map((o) => (
            <Option key={o.value} option={o} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
