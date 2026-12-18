// Reproductor del laboratorio: reiniciar, atrás, reproducir/pausar, adelante, la línea de tiempo y la velocidad (0,5× · 1× · 2×).
// Presentacional: no lleva temporizador ni estado, solo avisa de lo que pide la persona.
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Hint } from "@/components/Hint";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { LabTimeline } from "./LabTimeline";
import type { PlanEvent } from "./planModel";

export const SPEEDS = [0.5, 1, 2] as const;
export type LabSpeed = (typeof SPEEDS)[number];

export interface PlayerProps {
  events: PlanEvent[];
  /** Eventos ya aplicados (0..eventos). */
  step: number;
  playing: boolean;
  speed: LabSpeed;
  /** Resumen traducido de cada evento, en orden (nombre accesible de los segmentos). */
  summaries: string[];
  onRestart: () => void;
  onBack: () => void;
  /** Reproducir o pausar (en el final, reinicia: lo decide quien monta el reproductor). */
  onTogglePlay: () => void;
  onForward: () => void;
  onGo: (step: number) => void;
  onSpeed: (speed: LabSpeed) => void;
}

interface StepButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  children: React.ReactNode;
}

function IconButton({ label, onClick, disabled, primary, children }: StepButtonProps) {
  return (
    <Hint label={label}>
      <Button type="button" size="icon" variant={primary ? "default" : "outline"} aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Hint>
  );
}

function SpeedPicker({ speed, onSpeed }: Pick<PlayerProps, "speed" | "onSpeed">) {
  const { t } = useTranslation();
  const pick = (v: string) => {
    const next = SPEEDS.find((s) => String(s) === v);
    if (next) onSpeed(next);
  };
  // El Hint (tooltip) pisa `data-state` del ítem: el seleccionado se pinta con `aria-checked`.
  return (
    <ToggleGroup type="single" value={String(speed)} onValueChange={pick} aria-label={t("examples.speed")} spacing={0} className="rounded-xl bg-muted p-[3px]">
      {SPEEDS.map((s) => (
        <Hint key={s} label={t("examples.speedHint", { v: s })}>
          <ToggleGroupItem value={String(s)} aria-label={t("examples.speedHint", { v: s })} className="rounded-lg px-2.5 text-[13px] aria-checked:bg-background aria-checked:shadow-sm">
            {t("examples.speedValue", { v: s })}
          </ToggleGroupItem>
        </Hint>
      ))}
    </ToggleGroup>
  );
}

export function LabPlayer({ events, step, playing, speed, summaries, onRestart, onBack, onTogglePlay, onForward, onGo, onSpeed }: PlayerProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <IconButton label={t("examples.restart")} onClick={onRestart} disabled={step === 0 && !playing}><RotateCcw /></IconButton>
      <IconButton label={t("examples.back")} onClick={onBack} disabled={step === 0}><ChevronLeft /></IconButton>
      <IconButton label={playing ? t("examples.pause") : t("examples.play")} onClick={onTogglePlay} primary>
        {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
      </IconButton>
      <IconButton label={t("examples.forward")} onClick={onForward} disabled={step >= events.length}><ChevronRight /></IconButton>
      <LabTimeline events={events} step={step} summaries={summaries} onGo={onGo} />
      <SpeedPicker speed={speed} onSpeed={onSpeed} />
    </div>
  );
}
