import NumberFlow from "@number-flow/react";
import { Merge, Pause } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";
import { formatPages } from "./format";
import { stageLine, type RunModel } from "./runModel";
import type { Progress } from "./types";

interface Props {
  progress: Progress | null;
  model: RunModel;
  paused: boolean;
  /** Se pidió pausar pero el motor aún termina el tramo en curso. */
  pausing?: boolean;
  pct: number;
}

/** Cabecera de la unión: icono animado en círculo, título, línea del lote en curso (aria-live) y porcentaje grande. */
export function RunHeader({ progress, model, paused, pausing = false, pct }: Props) {
  const { t } = useLocale();
  const Icon = paused ? Pause : Merge;
  const cur = model.current;
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 bg-primary/5 px-6 py-3 max-[900px]:px-4">
      <div className="flex min-w-0 items-center gap-4">
        <span
          data-testid="run-icon"
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-full",
            paused ? "bg-warning/15 text-warning" : "bg-primary/10 text-primary motion-safe:animate-live",
          )}
        >
          <Icon className={cn("size-6", !paused && "motion-safe:animate-float")} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">{t("run.title")}</h2>
          <p id="run-lot-line" role="status" aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            <span>{stageLine(progress, model)}</span>
            {progress && cur && model.stage === "merge" && <span>{` · ${t("run.pagesOf", { done: model.pagesInLot, total: formatPages(cur.pages) })}`}</span>}
            {paused && <span>{` · ${t("run.paused")}`}</span>}
            {pausing && <span>{` · ${t("run.pausing")}`}</span>}
          </p>
        </div>
      </div>
      <NumberFlow value={pct} suffix="%" className="text-5xl font-semibold tabular-nums" aria-label={t("run.progressAria")} />
    </header>
  );
}
