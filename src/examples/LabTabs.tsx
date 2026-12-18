// Fila de pestañas del laboratorio (shadcn Tabs) y, a la derecha, la sugerencia «Prueba esto» de la pestaña activa (spec §3.2).
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/useLocale";
import { SCENARIO_ORDER, type ScenarioId } from "./scenarios";

export interface LabTabsProps {
  tab: ScenarioId;
  onTab: (id: ScenarioId) => void;
  /** Ejecuta la sugerencia de la pestaña activa. */
  onSuggest: () => void;
}

export function LabTabs({ tab, onTab, onSuggest }: LabTabsProps) {
  const { t } = useLocale();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Tabs value={tab} onValueChange={(v) => onTab(v as ScenarioId)} className="max-w-full min-w-0">
        <TabsList aria-label={t("examples.tabs.aria")} className="h-auto max-w-full flex-wrap justify-start">
          {SCENARIO_ORDER.map((id) => (
            <TabsTrigger key={id} value={id}>{t(`examples.tab.${id}`)}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Button
        variant="ghost"
        onClick={onSuggest}
        className="h-auto min-h-10 rounded-full border-dashed border-input px-3 py-1 text-[13px] font-normal whitespace-normal text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <Sparkles aria-hidden className="size-3.5 text-primary" />
        <span className="sr-only">{t("examples.suggest.lead")} </span>
        {t(`examples.suggest.${tab}`)}
      </Button>
    </div>
  );
}
