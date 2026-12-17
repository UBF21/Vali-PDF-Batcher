import NumberFlow from "@number-flow/react";
import { CircleCheck, Merge, Pause } from "lucide-react";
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
  /** Cierre de una unión completa: título de éxito, resumen y porcentaje en verde. */
  closing?: boolean;
}

/** Color del porcentaje (referencia 02): se tiñe del acento a medida que avanza (hasta el 85 %) y es verde al cerrar. */
export function pctColor(pct: number, closing: boolean): string {
  if (closing) return "var(--success)";
  return `color-mix(in srgb, var(--brand-text) ${Math.round(Math.max(0, Math.min(100, pct)) * 0.85)}%, var(--foreground))`;
}

/** Línea de estado (aria-live): lo que hace el motor o, al cerrar, el resumen; se anuncia una vez por cambio, no por fotograma. */
function StatusLine({ progress, model, paused, pausing, closing }: Omit<Props, "pct">) {
  const { t } = useLocale();
  const cur = model.current;
  return (
    <p id="run-lot-line" role="status" aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
      {closing ? (
        <span>{t("run.done.line", { count: model.sealed, pages: formatPages(model.pagesJoined) })}</span>
      ) : (
        <>
          <span>{stageLine(progress, model)}</span>
          {progress && cur && model.stage === "merge" && <span>{` · ${t("run.pagesOf", { done: model.pagesInLot, total: formatPages(cur.pages) })}`}</span>}
          {paused && <span>{` · ${t("run.paused")}`}</span>}
          {pausing && <span>{` · ${t("run.pausing")}`}</span>}
        </>
      )}
    </p>
  );
}

/** Cabecera de la unión: icono animado en círculo, título, línea del lote en curso (aria-live) y porcentaje grande. */
export function RunHeader({ progress, model, paused, pausing = false, pct, closing = false }: Props) {
  const { t } = useLocale();
  const Icon = closing ? CircleCheck : paused ? Pause : Merge;
  const tone = closing ? "bg-success/15 text-success" : paused ? "bg-warning/15 text-warning" : "bg-primary/10 text-primary motion-safe:animate-live";
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 bg-primary/5 px-6 py-3 max-[900px]:px-4">
      <div className="flex min-w-0 items-center gap-4">
        <span data-testid="run-icon" className={cn("grid size-12 shrink-0 place-items-center rounded-full", tone)}>
          <Icon className={cn("size-6", !paused && !closing && "motion-safe:animate-float")} aria-hidden />
        </span>
        <div className="min-w-0">
          {/* El cierre no repite el título del resultado («Todo unido correctamente»), que llega justo después con su propio anuncio. */}
          <h2 className="text-xl font-semibold tracking-tight">{closing ? t("run.done.title") : t("run.title")}</h2>
          <StatusLine progress={progress} model={model} paused={paused} pausing={pausing} closing={closing} />
        </div>
      </div>
      <NumberFlow
        data-testid="run-pct"
        value={closing ? 100 : pct}
        suffix="%"
        style={{ color: pctColor(pct, closing) }}
        className="text-5xl font-semibold tabular-nums transition-colors duration-[400ms]"
        aria-label={t("run.progressAria")}
      />
    </header>
  );
}
