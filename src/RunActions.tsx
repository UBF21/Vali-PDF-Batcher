import { Ban, Pause, Play } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OriginalsMode } from "./types";

const ORIGINALS_NOTE = {
  keep: "run.note.keep",
  copy: "run.note.copy",
  move: "run.note.move",
} as const satisfies Record<OriginalsMode, string>;

interface Props {
  originals: OriginalsMode;
  paused: boolean;
  /** Pausa pedida que el motor aún no confirmó. */
  pausingNow?: boolean;
  cancelling: boolean;
  pausing: boolean;
  stalled: boolean;
  onPause: () => void;
  onCancel: () => void;
  /** Durante el cierre la unión ya terminó: el pie se ve atenuado y no responde (no hay nada que pausar ni cancelar). */
  inert?: boolean;
}

/** Pie de la unión: texto tranquilizador y las acciones «Pausar»/«Reanudar» y «Cancelar». */
export function RunActions({ originals, paused, pausingNow = false, cancelling, pausing, stalled, onPause, onCancel, inert = false }: Props) {
  const { t } = useLocale();
  return (
    <footer inert={inert || undefined} className={cn("flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4 transition-opacity duration-200 max-[900px]:px-4", inert && "opacity-50")}>
      <div className="min-w-[14rem] flex-1 text-sm text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">{t("run.keepSealed")}</span> {t(ORIGINALS_NOTE[originals])}
        </p>
        {pausingNow && (
          <p role="status" className="mt-1 font-medium text-foreground">
            {t("run.pausing")} {t("run.pausingHint")}
          </p>
        )}
        {stalled && (
          <p role="alert" className="mt-1 font-medium text-foreground">
            {t("run.stalled")}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="lg" disabled={cancelling || pausing} onClick={onPause}>
          {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
          {paused ? t("run.resume") : t("run.pause")}
        </Button>
        <Button type="button" variant="outline" size="lg" disabled={cancelling} onClick={onCancel} className="text-destructive hover:text-destructive">
          <Ban aria-hidden />
          {cancelling ? t("run.cancelling") : t("common.cancel")}
        </Button>
      </div>
    </footer>
  );
}
