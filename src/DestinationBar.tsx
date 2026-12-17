import { FolderOpen, FolderSearch, Lightbulb, SlidersHorizontal, Tag } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, pickFolder } from "./api";
import { describeError } from "./errors";
import { useDestinationHint } from "./destinationHint";
import type { Settings } from "./types";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface Props {
  settings: Settings;
  onSettings: (s: Settings) => void;
  disabled: boolean;
  /** ¿El panel de reglas está visible? */
  rulesOpen: boolean;
  onToggleRules: () => void;
  /** Se pidió editar el nombre del lote (en ventana compacta abre el panel de reglas). */
  onEditName?: () => void;
  /** Aviso de un fallo al abrir la carpeta (lo muestra quien tiene la zona de mensajes). */
  onError?: (message: string) => void;
}

function DestinationButton({ settings, onSettings, disabled }: Pick<Props, "settings" | "onSettings" | "disabled">) {
  const { t } = useTranslation();
  const empty = settings.destination.trim() === "";
  const choose = async () => {
    const dir = await pickFolder();
    // Elegir la carpeta a mano también la recuerda como la última usada (P2).
    if (dir) onSettings({ ...settings, destination: dir, lastDestination: dir });
  };
  return (
    <Hint label={settings.destination || undefined}>
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={choose}
      className={cn("h-12 min-w-64 flex-1 justify-start gap-3 rounded-xl bg-card px-3 text-left font-normal", empty && "border-dashed")}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <FolderOpen className="size-4" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="text-xs text-muted-foreground">{t("dest.saveTo")}</span>
        <span className="truncate font-medium" data-vr-mask={empty ? undefined : ""}>
          {empty ? t("dest.choose") : settings.destination}
        </span>
      </span>
      {!empty && <span className="text-xs font-medium text-[var(--brand-text)]">{t("dest.change")}</span>}
    </Button>
    </Hint>
  );
}

/**
 * Barra horizontal sobre la lista (como la del descompresor de zips): dónde se guardará (elegir, cambiar y abrir la
 * carpeta), cómo se llamará cada lote y el botón «Reglas» que muestra u oculta el panel de la derecha.
 * El destino y el nombre viven solo aquí: la sección «Salida» del panel no los repite (conserva la edición del nombre).
 */
export function DestinationBar({ settings, onSettings, disabled, rulesOpen, onToggleRules, onEditName, onError }: Props) {
  const { t } = useTranslation();
  const hasDest = settings.destination.trim() !== "";
  const hint = useDestinationHint();
  const openDest = () => api.openPath(settings.destination).catch((e) => onError?.(t("dest.openFailed", { error: describeError(e) })));
  const editName = () => {
    onSettings({ ...settings, rulesPanelOpen: true, rulesOpen: ["output"] });
    onEditName?.();
  };
  return (
    <div className="flex flex-wrap items-center gap-3 border-t px-6 py-3 max-[900px]:px-4 short:gap-2 short:py-2">
      <DestinationButton settings={settings} onSettings={onSettings} disabled={disabled} />
      {hasDest && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="outline" size="icon-lg" className="size-12 rounded-xl short:size-10" aria-label={t("dest.open")} onClick={openDest}>
              <FolderSearch aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("dest.open")}</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" disabled={disabled} onClick={editName} aria-label={t("dest.nameAria", { template: settings.template })} className="h-12 short:h-10 min-w-44 max-w-72 justify-start gap-3 rounded-xl bg-card px-3 text-left font-normal max-[1100px]:max-w-52">
            <Tag className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="text-xs text-muted-foreground">{t("dest.name")}</span>
              <span className="truncate font-mono text-xs">{settings.template}</span>
            </span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("dest.nameTip")}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant={rulesOpen ? "secondary" : "outline"} className="h-12 rounded-xl px-4 short:h-10" aria-pressed={rulesOpen} aria-controls="reglas-cuerpo" aria-label={t("dest.rulesAria")} onClick={onToggleRules}>
            <SlidersHorizontal aria-hidden /> {t("dest.rules")}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{rulesOpen ? t("dest.hideRules") : t("dest.showRules")}</TooltipContent>
      </Tooltip>
      {hint && (
        <p data-testid="dest-hint" data-hint={hint} className="flex basis-full items-center gap-1.5 text-xs text-muted-foreground">
          <Lightbulb className="size-3.5 shrink-0" aria-hidden />
          {t(`dest.suggested.${hint}`)}
        </p>
      )}
    </div>
  );
}
