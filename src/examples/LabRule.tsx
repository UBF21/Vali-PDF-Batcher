// «La regla.»: el cuadro con la frase de la pestaña activa (spec §3.3).
import { Info } from "lucide-react";
import { useLocale } from "@/i18n/useLocale";
import type { ScenarioId } from "./scenarios";

export interface LabRuleProps {
  tab: ScenarioId;
}

export function LabRule({ tab }: LabRuleProps) {
  const { t } = useLocale();
  return (
    <div className="flex gap-3 rounded-xl border bg-surface-2 px-4 py-3">
      <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p className="leading-relaxed text-pretty">
        <b className="font-semibold">{t("examples.rule.lead")} </b>
        <span className="text-muted-foreground">{t(`examples.rule.${tab}`)}</span>
      </p>
    </div>
  );
}
