import { useId, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { HistoryControls } from "./HistoryControls";
import { MemoryControls } from "./MemoryControls";
import { PageHeader } from "./PageHeader";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/OptionSelect";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useLocale } from "./i18n/useLocale";
import { LANGUAGE_PREFS, LOCALES, type LanguagePref } from "./i18n/resources";
import type { Settings } from "./types";
import type { History } from "./useHistory";

interface Props {
  settings: Settings;
  /** Cambia solo algunos ajustes (se guardan al instante). */
  onPatch: (patch: Partial<Settings>) => void;
  history: Pick<History, "limit" | "entries" | "clear" | "setLimit">;
  onShowWelcome: () => void;
  /** Botón del menú lateral para el encabezado. */
  leading?: ReactNode;
}

const THEMES = [
  { value: "system", label: "theme.system", icon: Monitor },
  { value: "light", label: "theme.light", icon: Sun },
  { value: "dark", label: "theme.dark", icon: Moon },
] as const;

/** Selector de idioma: «Automático» sigue al de Windows. Los idiomas se escriben en su propio idioma (no se traducen), para poder volver si uno se equivoca. */
function LanguageRow({ value, onChange }: { value: LanguagePref; onChange: (v: LanguagePref) => void }) {
  const { t, locale } = useLocale();
  const id = useId();
  const nameOf = (code: (typeof LOCALES)[number]["code"]) => LOCALES.find((l) => l.code === code)?.endonym ?? code;
  return (
    <Row
      label={t("settings.language.label")}
      help={value === "system" ? `${t("settings.language.help")} ${t("settings.language.now", { language: nameOf(locale) })}` : t("settings.language.help")}
      htmlFor={id}
    >
      <OptionSelect
        id={id}
        ariaLabel={t("settings.language.label")}
        className="w-44"
        value={value}
        onChange={onChange}
        options={LANGUAGE_PREFS.map((p) => ({ value: p, label: p === "system" ? t("settings.language.system") : nameOf(p) }))}
      />
    </Row>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <h2 id={id} className="border-b bg-muted/40 px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <div className="divide-y">{children}</div>
    </section>
  );
}

/** Una fila de ajuste: el nombre y su explicación a la izquierda, el control a la derecha. */
function Row({ label, help, htmlFor, children }: { label: string; help: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </Label>
        ) : (
          <span className="text-sm font-medium">{label}</span>
        )}
        <p className="mt-0.5 text-sm text-muted-foreground">{help}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function SwitchRow({ id, label, help, checked, onChange }: { id: string; label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row label={label} help={help} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Row>
  );
}

/**
 * Pantalla «Ajustes» (spec §7.1): preferencias de la aplicación. Las reglas de la unión (límites, orden, salida) siguen
 * en el panel «Reglas» de Lotes y en los perfiles; aquí solo lo que no es una regla. Cada control lee y escribe el mismo
 * dato que su atajo en otra pantalla (el tema del menú lateral, el límite del historial), nunca una copia.
 */
function LanguageGroup({ settings, onPatch }: Pick<Props, "settings" | "onPatch">) {
  const { t } = useLocale();
  return (
    <Group title={t("settings.language.group")}>
      <LanguageRow value={settings.language} onChange={(language) => onPatch({ language })} />
    </Group>
  );
}

export function SettingsView({ settings, onPatch, history, onShowWelcome, leading }: Props) {
  const { t } = useLocale();
  const { theme = "system", setTheme } = useTheme();
  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} leading={leading} />
      </div>
      <ScrollArea className="min-h-0 flex-1 border-t">
        <div className="mx-auto flex max-w-3xl min-w-0 flex-col gap-4 px-8 py-6 max-[900px]:px-5">
          <LanguageGroup settings={settings} onPatch={onPatch} />
          <Group title={t("settings.appearance.group")}>
            <Row label={t("settings.appearance.label")} help={t("settings.appearance.help")}>
              <ToggleGroup type="single" role="radiogroup" aria-label={t("settings.appearance.label")} variant="outline" size="sm" spacing={0} value={theme} onValueChange={(v) => v && setTheme(v)}>
                {THEMES.map((o) => (
                  <ToggleGroupItem key={o.value} value={o.value} aria-label={t(o.label)} className="gap-2 px-3">
                    <o.icon aria-hidden />
                    {t(o.label)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Row>
          </Group>
          <Group title={t("settings.load.group")}>
            <SwitchRow
              id="ajuste-subcarpetas"
              label={t("settings.load.subfolders")}
              help={t("settings.load.subfoldersHelp")}
              checked={settings.includeSubfolders}
              onChange={(v) => onPatch({ includeSubfolders: v })}
            />
          </Group>
          <Group title={t("settings.notices.group")}>
            <SwitchRow
              id="ajuste-notificar"
              label={t("settings.notices.notify")}
              help={t("settings.notices.notifyHelp")}
              checked={settings.notifyOnFinish}
              onChange={(v) => onPatch({ notifyOnFinish: v })}
            />
          </Group>
          <Group title={t("settings.tray.group")}>
            <SwitchRow
              id="ajuste-bandeja"
              label={t("settings.tray.keep")}
              help={t("settings.tray.keepHelp")}
              checked={settings.keepInTray}
              onChange={(v) => onPatch({ keepInTray: v })}
            />
          </Group>
          <Group title={t("settings.history.group")}>
            <Row label={t("settings.history.label")} help={t("settings.history.help")}>
              <HistoryControls limit={history.limit} count={history.entries.length} onClear={history.clear} onSetLimit={history.setLimit} />
            </Row>
          </Group>
          <Group title={t("settings.memory.group")}>
            <Row label={t("settings.memory.manualOrder")} help={t("settings.memory.manualOrderHelp")}>
              <MemoryControls />
            </Row>
          </Group>
          <Group title={t("settings.help.group")}>
            <Row label={t("settings.help.label")} help={t("settings.help.help")}>
              <Button type="button" variant="outline" size="lg" onClick={onShowWelcome}>
                {t("settings.help.show")}
              </Button>
            </Row>
          </Group>
        </div>
      </ScrollArea>
    </>
  );
}
