import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { api } from "./api";
import { ResultActions } from "./ResultActions";
import { ResultHeader } from "./ResultHeader";
import { ResultLots } from "./ResultLots";
import { ResultSide, hasSideContent } from "./ResultSide";
import { bannerState, exportReport } from "./report";
import { retryView } from "./resultRetry";
import type { Finished, LeftOut, OriginalsMode } from "./types";

interface ResultBannerProps {
  finished: Finished;
  dest: string;
  onNew: () => void;
  /** Pendientes que quedaron fuera de la unión. Con ellos el resultado nunca es un éxito limpio. */
  leftOut?: LeftOut[];
  /** Vuelve a la revisión con solo esos pendientes. */
  onRetryPending?: () => void;
  /** Opción de originales con la que se lanzó la unión: permite avisar de que una cancelación no tocó nada. */
  originalsMode?: OriginalsMode;
  /** Reintenta solo los lotes fallidos con su identidad (P4); sin esto el resultado no ofrece el botón. */
  onRetryFailed?: () => void;
  /** Reintentos ya hechos sobre esta corrida y por qué no se pudo lanzar el último. */
  retryAttempts?: number;
  retryError?: string | null;
}

/** Texto del botón de reintento según lo que vuelve a la revisión. */
function retryLabel(t: TFunction, pending: number, failedLots: number): string {
  if (failedLots === 0) return t("result.retry.pending");
  return pending > 0 ? t("result.retry.both") : t("result.retry.failed");
}

/** Pantalla de «terminado»: cabecera con estadísticas, lotes generados, rutas/avisos/pendientes y acciones. */
export function ResultBanner({ finished, dest, onNew, leftOut = [], onRetryPending, originalsMode = "keep", onRetryFailed, retryAttempts = 0, retryError = null }: ResultBannerProps) {
  const { t } = useTranslation();
  const [actionError, setActionError] = useState<string | null>(null);
  const run = async (task: () => Promise<unknown>, message: string) => {
    setActionError(null);
    try {
      await task();
    } catch {
      setActionError(message);
    }
  };
  const again = retryView(t, finished, retryAttempts, onRetryFailed, retryError);
  const state = bannerState(finished, leftOut.length);
  const failedLots = finished.results.filter((r) => r.status === "failed" && (r.docs?.length ?? 0) > 0).length;
  const hasResults = finished.results.length > 0;
  const hasSide = hasSideContent(finished, leftOut.length);
  const place = (p: string) => run(() => api.openPath(p), t("result.err.openLocation"));
  const reveal = (p: string) => run(() => api.revealPath(p), t("result.err.openLocation"));

  return (
    <TooltipProvider>
      <section role="status" className="flex min-h-0 w-full animate-rise flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
        <ResultHeader state={state} finished={finished} leftOutCount={leftOut.length} />
        <Separator />
        {(hasResults || hasSide) && (
          <ScrollArea data-slot="result-body" className="min-h-0 flex-1">
          <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-6 p-6 max-[900px]:grid-cols-1 max-[900px]:p-4">
            {hasResults && (
              <div className="flex min-w-0 flex-col gap-2">
                <h3 className="text-sm font-semibold">{t("result.generated")}</h3>
                {again.summary && (
                  <p data-testid="retry-summary" className="text-xs text-muted-foreground">
                    {again.summary}
                  </p>
                )}
                <ResultLots results={finished.results} onReveal={reveal} onOpen={(p) => void run(() => api.openDocument(p), t("ctx.err.openOutput"))} />
              </div>
            )}
            {hasSide && (
              <div className={cn("flex min-w-0 flex-col gap-3", !hasResults && "col-span-2 max-[900px]:col-span-1")}>
                <ResultSide
                  finished={finished}
                  dest={dest}
                  leftOut={leftOut}
                  originalsMode={originalsMode}
                  onOpen={place}
                  onCopyError={() => setActionError(t("result.err.copyPath"))}
                />
              </div>
            )}
          </div>
          </ScrollArea>
        )}
        <Separator />
        <ResultActions
          actionError={actionError ?? again.error ?? again.note}
          failedRetry={again.button}
          hasResults={hasResults}
          canRetry={(leftOut.length > 0 || failedLots > 0) && onRetryPending != null}
          retryLabel={retryLabel(t, leftOut.length, failedLots)}
          onNew={onNew}
          onRetry={onRetryPending}
          onReport={() => run(() => exportReport(finished, leftOut), t("result.err.saveReport"))}
          onOpenFolder={() => run(() => api.openPath(dest), t("result.err.openFolder"))}
        />
      </section>
    </TooltipProvider>
  );
}
