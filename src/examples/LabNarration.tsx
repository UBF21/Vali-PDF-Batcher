// Narración del paso: la ÚNICA región viva del laboratorio (`role="status"`, cortés). Muestra «PASO n / N», la frase del evento
// (derivada solo de él, ver `narration.ts`) y las teclas del reproductor. Presentacional.
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Kbd } from "@/components/ui/kbd";
import type { Narration } from "./narration";
import { narrationText } from "./narrationText";

export interface NarrationProps {
  /** Eventos ya aplicados (0 = paso inicial) y total de eventos. */
  step: number;
  total: number;
  /** Lo que se dice en este paso (`narrate`); el paso 0 trae la invitación. */
  narration: Narration;
}

export function LabNarration({ step, total, narration }: NarrationProps) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-live="polite" className="flex min-h-15 items-start gap-3 rounded-xl border bg-surface-2 p-4">
      <span className="mt-1 text-[11px] font-semibold tracking-[.08em] whitespace-nowrap text-primary uppercase tabular-nums">
        {t("examples.stepOf", { n: step, total })}
      </span>
      <span className="flex-1 text-[14.5px] leading-[1.55] text-pretty">{narrationText(t, narration)}</span>
      <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground max-[900px]:hidden" aria-hidden="true">
        <Kbd>{t("examples.keySpace")}</Kbd>
        <Kbd><ArrowLeft /></Kbd>
        <Kbd><ArrowRight /></Kbd>
      </span>
    </div>
  );
}
