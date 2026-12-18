// Línea de tiempo del reproductor: un segmento (botón de 40 × 40 px con una barra de 6 px) por evento del plan. Se colorea al llegar a él
// según lo que pasó; el actual crece en vertical. Presentacional: el paso y el salto los manda quien la monta.
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PlanEvent } from "./planModel";

export interface TimelineProps {
  events: PlanEvent[];
  /** Eventos ya aplicados (0..eventos): el segmento `step - 1` es el actual. */
  step: number;
  /** Resumen traducido de cada evento (la narración), en el mismo orden: va en el nombre accesible del segmento. */
  summaries: string[];
  /** Salta al paso `n` (1..eventos: el estado tras aplicar ese evento). */
  onGo: (step: number) => void;
}

/** Color de un evento: colocar = primary, sellar = success, no cabe / antes = warning, excede = destructive. */
export function segmentTone(e: PlanEvent): string {
  if (e.t === "place") return "bg-primary";
  if (e.why === "big") return "bg-destructive";
  return e.why === "nofit" || e.why === "before" ? "bg-warning" : "bg-success";
}

interface SegmentProps {
  tone: string;
  reached: boolean;
  current: boolean;
  label: string;
  onClick: () => void;
}

const Segment = memo(function Segment({ tone, reached, current, label, onClick }: SegmentProps) {
  return (
    <Button
      variant="ghost"
      aria-label={label}
      aria-current={current ? "step" : undefined}
      onClick={onClick}
      className="h-10 max-w-11 min-w-10 flex-1 rounded-sm p-0 px-0.5 hover:bg-transparent"
    >
      <i
        data-reached={reached}
        className={cn(
          "block h-1.5 w-full rounded-full transition-[background-color,transform] duration-350 ease-out-expo",
          reached ? tone : "bg-foreground/15",
          current ? "scale-y-[1.6]" : "scale-y-100",
        )}
      />
    </Button>
  );
});

export function LabTimeline({ events, step, summaries, onGo }: TimelineProps) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("examples.steps")} className="flex min-w-0 flex-1 basis-60 flex-wrap items-center px-3">
      {events.map((e, i) => (
        <Segment
          key={i}
          tone={segmentTone(e)}
          reached={i < step}
          current={i === step - 1}
          label={t("examples.goStep", { n: i + 1, summary: summaries[i] ?? "" })}
          onClick={() => onGo(i + 1)}
        />
      ))}
    </div>
  );
}
