import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { pickPdfs } from "./api";
import { PageHeader } from "./PageHeader";
import { Steps } from "./Steps";
import { DropZone } from "./DropZone";
import { PlanChart } from "./PlanChart";
import { LotList } from "./LotList";
import { CommonPassword } from "./PendingPasswords";
import { RulesPanel } from "./RulesPanel";
import { RunPanel } from "./RunPanel";
import { ResultBanner } from "./ResultBanner";
import { Button } from "@/components/ui/button";
import { canStart } from "./lots";
import { lotsLabel, startLabel } from "./labels";
import { useTemplateCheck, type Batch } from "./hooks";
import type { Settings } from "./types";

/** Archivos o carpetas soltados sobre la ventana (requiere ventana Tauri). */
function useDropTarget(onPaths: (p: string[]) => void) {
  const [over, setOver] = useState(false);
  const handler = useRef(onPaths);
  useEffect(() => {
    handler.current = onPaths;
  }, [onPaths]);
  useEffect(() => {
    let cancelled = false;
    let un: (() => void) | undefined;
    try {
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const t = e.payload.type;
          if (t === "enter" || t === "over") setOver(true);
          else if (t === "leave") setOver(false);
          else if (t === "drop") {
            setOver(false);
            handler.current(e.payload.paths);
          }
        })
        .then((f) => (cancelled ? f() : (un = f)))
        .catch(() => undefined);
    } catch {
      // Fuera de una ventana Tauri (p. ej. pnpm dev en el navegador).
    }
    return () => {
      cancelled = true;
      un?.();
    };
  }, []);
  return over;
}

/** Motivo textual por el que Unir está desactivado, o null si puede iniciar. */
function blockedReason(batch: Batch, settings: Settings, templateError: string | null): string | null {
  const lots = batch.plan?.lots.length ?? 0;
  if (batch.previewing) return "Analizando…";
  if (batch.analysisFailed) return "No se pudieron analizar los archivos";
  if (!batch.ready) return "Calculando lotes…";
  if (lots === 0) return "No hay documentos para unir";
  if (!settings.destination) return "Elige una carpeta en «Guardar en»";
  if (templateError) return `Nombre del lote: ${templateError}`;
  return null;
}

interface BatchViewProps {
  batch: Batch;
  settings: Settings;
  onSettings: (s: Settings) => void;
  /** Botón del menú lateral para el encabezado (lo aporta App, que es quien tiene la barra). */
  menuButton?: ReactNode;
}

export function BatchView({ batch, settings, onSettings, menuButton }: BatchViewProps) {
  const { phase, plan, docs } = batch;
  const [runKey, setRunKey] = useState(0);
  const over = useDropTarget(batch.addPaths);
  const lots = plan?.lots.length ?? 0;
  const templateError = useTemplateCheck(settings.template, settings.conflict === "overwrite");
  const can =
    canStart({ phase, previewing: batch.previewing, planPending: !batch.ready, lotsCount: lots }) &&
    !!settings.destination &&
    !templateError;
  const reason = blockedReason(batch, settings, templateError);
  // Las reglas siempre se pueden corregir, aunque no haya plan (p. ej. por límites inválidos).
  const showRules = phase === "idle" && (batch.paths.length > 0 || !!batch.error);
  const analyzing = phase === "idle" && docs.length === 0 && batch.paths.length > 0 && !batch.error;

  // Documentos que irán a algún lote y tienen restricciones de permisos.
  const readOnlyCount = plan ? plan.lots.reduce((n, l) => n + l.docs.filter((i) => docs[i]?.readOnly).length, 0) : 0;
  const dupCount = batch.duplicates.size;
  const hasLockedPending = docs.some((d) => d.status === "needsPassword" || d.status === "wrongPassword");

  const start = () => {
    if (!can) return;
    setRunKey((k) => k + 1);
    batch.start();
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-6">
      <PageHeader title="Nuevo lote" subtitle="Une tus PDFs en lotes con límite de páginas o de peso" leading={menuButton}>
        <Steps phase={phase} hasRows={docs.length > 0} />
      </PageHeader>
      <div aria-live="polite" className="empty:hidden">
        {batch.error && !(phase === "finished" && batch.finished?.error === batch.error) && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted px-4 py-2 text-sm">
            <p className="flex min-w-0 flex-1 items-start gap-2">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="break-words">{batch.error}</span>
            </p>
            {batch.analysisFailed && (
              <>
                <Button type="button" variant="outline" onClick={batch.retry}>
                  Reintentar
                </Button>
                <Button type="button" variant="outline" onClick={batch.clear}>
                  Quitar todo
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {phase === "running" && <RunPanel key={runKey} progress={batch.progress} plan={plan} onCancel={batch.cancel} onPause={batch.pause} />}
      {phase === "finished" && batch.finished && (
        <ResultBanner finished={batch.finished} dest={settings.destination} onNew={batch.reset} />
      )}
      {phase === "idle" && docs.length === 0 && <DropZone over={over} onAdd={batch.addPaths} />}
      {phase === "idle" && batch.analyzeProgress && batch.analyzeProgress.total > 0 ? (
        <div className="flex flex-col gap-2">
          <p id="analyze-line" role="status" className="text-sm text-muted-foreground tabular-nums">
            Analizando {batch.analyzeProgress.done} de {batch.analyzeProgress.total}…
          </p>
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-labelledby="analyze-line"
            aria-valuenow={Math.round((batch.analyzeProgress.done / batch.analyzeProgress.total) * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full origin-left bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
              style={{ transform: `scaleX(${Math.min(1, batch.analyzeProgress.done / batch.analyzeProgress.total)})` }}
            />
          </div>
        </div>
      ) : (
        analyzing && (
          <p role="status" className="text-sm text-muted-foreground">
            Analizando…
          </p>
        )
      )}
      {showRules && (
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="flex min-w-0 flex-col gap-4">
            {plan && (
              <>
                <PlanChart plan={plan} maxPages={settings.maxPages} />
                {readOnlyCount > 0 && (
                  <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {readOnlyCount === 1
                      ? "1 documento con restricciones de permisos se unirá igualmente"
                      : `${readOnlyCount} documentos con restricciones de permisos se unirán igualmente`}
                  </p>
                )}
                {batch.hasEncryptedSource && (
                  <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    Los lotes se guardarán sin contraseña.
                  </p>
                )}
                {dupCount > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <p role="status" className="flex min-w-0 flex-1 items-start gap-2">
                      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {dupCount === 1 ? "1 documento duplicado" : `${dupCount} documentos duplicados`}
                    </p>
                    <Button type="button" variant="outline" onClick={batch.removeDuplicates}>
                      Quitar duplicados
                    </Button>
                  </div>
                )}
                {hasLockedPending && <CommonPassword onApply={batch.applyPasswordToAll} />}
                <LotList
                  docs={docs}
                  plan={plan}
                  maxPages={settings.maxPages}
                  onRemove={batch.removePath}
                  duplicates={batch.duplicates}
                  onTryPassword={batch.tryPassword}
                />
              </>
            )}
          </div>
          <RulesPanel s={settings} onChange={onSettings} disabled={false} />
        </div>
      )}
      {phase === "idle" && plan && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 shadow-xs">
          <span className="text-sm text-muted-foreground tabular-nums">
            {lotsLabel(plan.stats.lots)} · {plan.stats.pages} págs
            {plan.pending.length > 0 && ` · ${plan.pending.length} pendientes`}
          </span>
          <div className="flex items-center gap-3">
            {reason && (
              <span role="status" className="text-sm text-muted-foreground">
                {reason}
              </span>
            )}
            <Button type="button" variant="outline" size="lg" onClick={async () => {
              const f = await pickPdfs();
              if (f.length > 0) batch.addPaths(f);
            }}>
              Añadir PDFs
            </Button>
            <Button type="button" size="lg" disabled={!can} onClick={start}>
              {startLabel(plan.stats.lots)}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
