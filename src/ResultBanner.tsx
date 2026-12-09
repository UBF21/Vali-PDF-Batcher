import { useState } from "react";
import { CircleAlert, CircleCheck, FolderOpen, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "./api";
import { formatPages } from "./format";
import { bannerState, exportReport } from "./report";
import type { Finished } from "./types";

const TITLE = {
  error: "La unión no se pudo completar",
  cancelled: "Unión cancelada",
  warnings: "Unión terminada con avisos",
  empty: "No se creó ningún lote",
  success: "Todo unido correctamente",
} as const;

export function ResultBanner({ finished, dest, onNew }: { finished: Finished; dest: string; onNew: () => void }) {
  const [actionError, setActionError] = useState<string | null>(null);
  const run = async (task: () => Promise<unknown>, message: string) => {
    setActionError(null);
    try {
      await task();
    } catch {
      setActionError(message);
    }
  };
  const state = bannerState(finished);
  const sealed = finished.results.filter((r) => r.status === "sealed");
  const failed = finished.results.filter((r) => r.status === "failed");
  const pages = sealed.reduce((a, r) => a + r.pages, 0);
  const Icon = state === "success" ? CircleCheck : state === "warnings" ? TriangleAlert : CircleAlert;
  const tone = state === "success" ? "text-success" : state === "warnings" ? "text-warning" : "text-muted-foreground";
  const hasResults = finished.results.length > 0;
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4 shadow-xs" role="status">
      <Icon className={`size-6 shrink-0 ${tone}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold">{TITLE[state]}</h2>
        {state === "error" ? (
          <p className="text-sm text-muted-foreground break-words">{finished.error}</p>
        ) : (
          state !== "empty" && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {sealed.length} {sealed.length === 1 ? "lote sellado" : "lotes sellados"} · {formatPages(pages)}
              {failed.length > 0 && ` · ${failed.length} ${failed.length === 1 ? "falló" : "fallaron"}`}
            </p>
          )
        )}
        {state === "error" && sealed.length > 0 && (
          <p className="text-sm text-muted-foreground tabular-nums">
            Antes del fallo se sellaron {sealed.length} {sealed.length === 1 ? "lote" : "lotes"}.
          </p>
        )}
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
        <Button type="button" variant="outline" size="lg" onClick={() => run(() => exportReport(finished), "No se pudo guardar el reporte.")}>Reporte</Button>
      )}
      <Button type="button" variant="outline" size="lg" onClick={() => run(() => api.openPath(dest), "No se pudo abrir la carpeta.")}>
        <FolderOpen aria-hidden />Abrir carpeta
      </Button>
      <Button type="button" size="lg" className="px-6 font-semibold" onClick={onNew}>Nuevo lote</Button>
    </section>
  );
}
