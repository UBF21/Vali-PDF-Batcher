import { useId, type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { HistoryControls } from "./HistoryControls";
import { PageHeader } from "./PageHeader";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  { value: "system", label: "Automático", icon: Monitor },
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Oscuro", icon: Moon },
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
      <Select value={value} onValueChange={(v) => onChange(v as LanguagePref)}>
        <SelectTrigger id={id} aria-label={t("settings.language.label")} className="h-10 w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {LANGUAGE_PREFS.map((p) => (
            <SelectItem key={p} value={p}>
              {p === "system" ? t("settings.language.system") : nameOf(p)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
  const { theme = "system", setTheme } = useTheme();
  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title="Ajustes" subtitle="Preferencias de la aplicación. Las reglas de cada unión están en «Reglas»." leading={leading} />
      </div>
      <ScrollArea className="min-h-0 flex-1 border-t">
        <div className="mx-auto flex max-w-3xl min-w-0 flex-col gap-4 px-8 py-6 max-[900px]:px-5">
          <LanguageGroup settings={settings} onPatch={onPatch} />
          <Group title="Apariencia">
            <Row label="Tema" help="Automático sigue al sistema; también puedes fijarlo claro u oscuro.">
              <ToggleGroup type="single" role="radiogroup" aria-label="Tema" variant="outline" size="sm" spacing={0} value={theme} onValueChange={(v) => v && setTheme(v)}>
                {THEMES.map((t) => (
                  <ToggleGroupItem key={t.value} value={t.value} aria-label={t.label} className="gap-2 px-3">
                    <t.icon aria-hidden />
                    {t.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Row>
          </Group>
          <Group title="Al cargar documentos">
            <SwitchRow
              id="ajuste-subcarpetas"
              label="Incluir subcarpetas"
              help="Al añadir una carpeta se toman también los PDF de sus subcarpetas. Apagado: solo los de la propia carpeta."
              checked={settings.includeSubfolders}
              onChange={(v) => onPatch({ includeSubfolders: v })}
            />
          </Group>
          <Group title="Avisos">
            <SwitchRow
              id="ajuste-notificar"
              label="Notificar al terminar una unión"
              help="Muestra una notificación de Windows solo si la ventana no está en primer plano."
              checked={settings.notifyOnFinish}
              onChange={(v) => onPatch({ notifyOnFinish: v })}
            />
          </Group>
          <Group title="Historial">
            <Row label="Registro de uniones" help="Cuántas ejecuciones se conservan en «Historial». Vaciarlo no toca tus archivos.">
              <HistoryControls limit={history.limit} count={history.entries.length} onClear={history.clear} onSetLimit={history.setLimit} />
            </Row>
          </Group>
          <Group title="Ayuda">
            <Row label="Bienvenida" help="Repasa la presentación de primera vez.">
              <Button type="button" variant="outline" size="lg" onClick={onShowWelcome}>
                Ver la bienvenida
              </Button>
            </Row>
          </Group>
        </div>
      </ScrollArea>
    </>
  );
}
