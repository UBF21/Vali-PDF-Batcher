import { Eye, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint, TextTip } from "@/components/Hint";
import { useLocale } from "../i18n/useLocale";

interface Props {
  active: boolean;
  folder: string;
  onStop: () => void;
  /** Lleva a la vista Vigilancia (con la barra plegada, el icono es lo único visible). */
  onOpen: () => void;
}

/**
 * Indicador permanente de la barra lateral mientras se vigila (spec G, garantía 1): «Vigilando: C:\Entrada» y «Detener». Con la barra
 * plegada queda el icono, con la ruta en su consejo.
 */
export function WatchIndicator({ active, folder, onStop, onOpen }: Props) {
  const { t } = useLocale();
  if (!active) return null;
  const label = t("watch.indicator", { folder });
  return (
    <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2 py-1.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-0 group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:p-0">
      <Hint label={label} side="right">
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-primary" aria-label={label} onClick={onOpen}>
          <Eye className="animate-pulse motion-reduce:animate-none" aria-hidden />
        </Button>
      </Hint>
      <TextTip tip={folder} className="min-w-0 flex-1 truncate text-xs font-medium group-data-[collapsible=icon]:hidden">
        {label}
      </TextTip>
      <Button type="button" variant="outline" size="sm" className="shrink-0 group-data-[collapsible=icon]:hidden" onClick={onStop}>
        <Square aria-hidden />
        {t("watch.stop")}
      </Button>
    </div>
  );
}
