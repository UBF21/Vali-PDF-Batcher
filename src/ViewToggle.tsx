import type { KeyboardEvent } from "react";
import { LayoutGrid, List } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ViewMode } from "./types";

const OPTIONS = [
  { value: "list", label: "list.viewList", icon: List },
  { value: "thumbs", label: "list.viewThumbs", icon: LayoutGrid },
] as const satisfies readonly { value: ViewMode; label: string; icon: typeof List }[];

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Conmutador «Lista / Miniaturas» (spec §5.15): un grupo de opciones excluyentes (radiogroup) con flechas del teclado
 * —que además eligen— y un solo tabulador (la opción activa). Pulsar la vista ya activa no hace nada: siempre hay una vista.
 */
export function ViewToggle({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  const { t } = useTranslation();
  const onKeyDown = (e: KeyboardEvent, index: number) => {
    const step = STEP[e.key];
    if (!step) return;
    const next = OPTIONS[(index + step + OPTIONS.length) % OPTIONS.length];
    if (next.value !== value) onChange(next.value);
  };
  return (
    <ToggleGroup
      type="single"
      role="radiogroup"
      aria-label={t("list.view")}
      variant="outline"
      size="sm"
      spacing={0}
      value={value}
      onValueChange={(v) => v && v !== value && onChange(v as ViewMode)}
    >
      {OPTIONS.map((o, i) => (
        <ToggleGroupItem key={o.value} value={o.value} aria-label={t(o.label)} className="gap-2 px-3" onKeyDown={(e) => onKeyDown(e, i)}>
          <o.icon aria-hidden />
          {t(o.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
