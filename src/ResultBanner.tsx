import { useState } from "react";
import { CircleAlert, CircleCheck, FileText, FolderOpen, RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "./api";
import { formatPages } from "./format";
import { leftOutReason, pendingLabel } from "./labels";
import { bannerState, exportReport, firstFailure, lotWarnings, originalsSummary, reportErrors, reportFileNames } from "./report";
import type { Finished, LeftOut, OriginalsMode } from "./types";

const TITLE = {
  error: "La unión no se pudo completar",
  cancelled: "Unión cancelada",
  warnings: "Unión terminada con avisos",
  empty: "No se creó ningún lote",
  success: "Todo unido correctamente",
} as const;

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
}

const PARTICIPLE = { copy: ["copiado", "copiados"], move: ["movido", "movidos"], keep: ["", ""] } as const;
const INFINITIVE = { copy: "copiar", move: "mover", keep: "" } as const;

export function ResultBanner({ finished, dest, onNew, leftOut = [], onRetryPending, originalsMode = "keep" }: ResultBannerProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const run = async (task: () => Promise<unknown>, message: string) => {
    setActionError(null);
    try {
      await task();
    } catch {
      setActionError(message);
    }
  };
  const state = bannerState(finished, leftOut.length);
  const sealed = finished.results.filter((r) => r.status === "sealed");
  const failed = finished.results.filter((r) => r.status === "failed");
  const pages = sealed.reduce((a, r) => a + r.pages, 0);
  const Icon = state === "success" ? CircleCheck : state === "warnings" ? TriangleAlert : CircleAlert;
  const tone = state === "success" ? "text-success" : state === "warnings" ? "text-warning" : "text-muted-foreground";
  // Con un error interno el texto de arriba ya es el motivo; si no, se muestra el del primer lote fallido.
  const reason = finished.error != null ? null : firstFailure(finished);
  const hasResults = finished.results.length > 0;
  const originals = originalsSummary(finished);
  const warnings = lotWarnings(finished);
  const savedReports = reportFileNames(finished);
  const failedReports = reportErrors(finished);
  const untouched = finished.cancelled && originalsMode !== "keep";
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4 shadow-xs" role="status">
      <Icon className={`size-6 shrink-0 ${tone}`} aria-hidden />
      <div className="min-w-[16rem] flex-1">
        <h2 className="text-base font-semibold">{TITLE[state]}</h2>
        {state === "error" && finished.error != null ? (
          <p className="text-sm text-muted-foreground break-words">{finished.error}</p>
        ) : (
          state !== "empty" && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {sealed.length} {sealed.length === 1 ? "lote sellado" : "lotes sellados"} · {formatPages(pages)}
              {failed.length > 0 && ` · ${failed.length} ${failed.length === 1 ? "falló" : "fallaron"}`}
              {leftOut.length > 0 && ` · ${pendingLabel(leftOut.length)} ${leftOut.length === 1 ? "quedó" : "quedaron"} fuera`}
            </p>
          )
        )}
        {reason && (
          <p className="mt-1 flex items-start gap-2 text-sm text-muted-foreground break-words">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{reason}</span>
          </p>
        )}
        {state === "error" && sealed.length > 0 && (
          <p className="text-sm text-muted-foreground tabular-nums">
            Antes del fallo se sellaron {sealed.length} {sealed.length === 1 ? "lote" : "lotes"}.
          </p>
        )}
        {originals && originals.done > 0 && (
          <p className="mt-1 flex items-start gap-2 text-sm text-muted-foreground break-words">
            <FolderOpen className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {originals.done} {originals.done === 1 ? "original" : "originales"} {PARTICIPLE[originals.mode][originals.done === 1 ? 0 : 1]} a {originals.dir}
            </span>
          </p>
        )}
        {originals && originals.failures.length > 0 && (
          <div className="mt-1 text-sm text-muted-foreground">
            <p className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <span>
                {originals.failures.length} {originals.failures.length === 1 ? "original no se pudo" : "originales no se pudieron"} {INFINITIVE[originals.mode]} y se{" "}
                {originals.failures.length === 1 ? "quedó" : "quedaron"} donde {originals.failures.length === 1 ? "estaba" : "estaban"}.
              </span>
            </p>
            <ul aria-label={`Originales que no se pudieron ${INFINITIVE[originals.mode]}`} className="mt-1 flex flex-col gap-1 pl-6">
              {originals.failures.map((f) => (
                <li key={f.name} className="break-words">
                  <span className="font-medium">{f.name}</span>: {f.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        {savedReports.length > 0 && (
          <p className="mt-1 flex items-start gap-2 text-sm text-muted-foreground break-words">
            <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {savedReports.length === 1 ? "Reporte guardado" : "Reportes guardados"} en {finished.reports?.dir}: {savedReports.join(", ")}
            </span>
          </p>
        )}
        {failedReports.map((e) => (
          <p key={e} className="mt-1 flex items-start gap-2 text-sm text-muted-foreground break-words">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <span>Reporte automático: {e}</span>
          </p>
        ))}
        {warnings.map((w) => (
          <p key={w} className="mt-1 flex items-start gap-2 text-sm text-muted-foreground break-words">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <span>{w}</span>
          </p>
        ))}
        {untouched && <p className="mt-1 text-sm text-muted-foreground">Los originales no se tocaron.</p>}
        <p aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground empty:hidden">
          {actionError && (
            <>
              <CircleAlert className="size-4 shrink-0" aria-hidden />
              {actionError}
            </>
          )}
        </p>
      </div>
      {hasResults && (
        <Button type="button" variant="outline" size="lg" onClick={() => run(() => exportReport(finished, leftOut), "No se pudo guardar el reporte.")}>Reporte</Button>
      )}
      {leftOut.length > 0 && onRetryPending && (
        <Button type="button" variant="outline" size="lg" onClick={onRetryPending}>
          <RotateCcw aria-hidden />Reintentar pendientes
        </Button>
      )}
      <Button type="button" variant="outline" size="lg" onClick={() => run(() => api.openPath(dest), "No se pudo abrir la carpeta.")}>
        <FolderOpen aria-hidden />Abrir carpeta
      </Button>
      <Button type="button" size="lg" className="px-6 font-semibold" onClick={onNew}>Nuevo lote</Button>
      {leftOut.length > 0 && (
        <div className="basis-full border-t pt-3 text-sm sm:pl-10">
          {state === "empty" && (
            <p className="mb-1 text-muted-foreground tabular-nums">
              {leftOut.length === 1 ? "1 pendiente quedó fuera" : `${leftOut.length} pendientes quedaron fuera`}
            </p>
          )}
          <ul aria-label="Pendientes que quedaron fuera" className="flex flex-col gap-1">
            {leftOut.map((l) => (
              <li key={l.path} className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 truncate" title={l.name}>
                  {l.name}
                </span>
                <span className={`shrink-0 text-xs ${l.status === "needsPassword" || l.status === "wrongPassword" ? "text-warn" : "text-muted-foreground"}`}>
                  {leftOutReason(l.status)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
