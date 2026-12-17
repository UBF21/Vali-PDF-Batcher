import i18next from "i18next";
import { CircleAlert, FileLock2, FolderInput, Info, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useLocale } from "../i18n/useLocale";
import type { PendingDoc, RunStep, WatchStateEvent } from "./types";

/** Lo que hace falta para describir el estado. */
export interface StatusInput {
  active: boolean;
  state: WatchStateEvent | null;
  step: RunStep | null;
}

/** «12 s» o «4 min 05 s». */
function timeText(secs: number): string {
  if (secs < 60) return `${secs} s`;
  return `${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, "0")} s`;
}

function waitingText(s: WatchStateEvent): string {
  const base = i18next.t("watch.state.waiting", { count: s.stable, min: s.minDocs });
  return s.secsLeft != null ? `${base} · ${i18next.t("watch.state.timer", { time: timeText(s.secsLeft) })}` : base;
}

/** La unión automática en curso: en cola, uniendo (lote N de M) o preparándose. */
function stepText(step: RunStep): string {
  if (step.kind === "queued") return i18next.t("watch.state.queued");
  if (step.kind === "running" && step.total > 0) return i18next.t("watch.state.running", { lot: step.lot, total: step.total });
  return i18next.t("watch.state.preparing");
}

/** Lo que dice el sondeo: esperando, estabilizándose, esperando al mínimo o con un conjunto listo. */
function phaseText(state: WatchStateEvent): string {
  if (state.phase === "settling") return i18next.t("watch.state.settling", { count: state.docs, secs: state.secsLeft ?? 0 });
  if (state.phase === "waiting") return waitingText(state);
  if (state.phase === "ready") return i18next.t("watch.state.preparing");
  return i18next.t("watch.state.idle");
}

/** La frase del estado en vivo (spec §2.1). */
export function statusLine({ active, state, step }: StatusInput): string {
  if (step) return stepText(step);
  return active && state ? phaseText(state) : i18next.t("watch.state.off");
}

interface Props extends StatusInput {
  error: string | null;
  orderNotice: boolean;
}

/** Estado en vivo: la frase, una barra mientras une y el motivo de una pausa o de un rechazo. */
export function WatchStatus(p: Props) {
  const { t } = useLocale();
  const running = p.step?.kind === "running" && p.step.total > 0 ? p.step : null;
  return (
    <section aria-label={t("watch.statusTitle")} className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium">
        {p.step ? <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : <FolderInput className="size-4 text-muted-foreground" aria-hidden />}
        {statusLine(p)}
      </p>
      {running && <Progress value={(100 * (running.lot - 1)) / running.total} aria-label={t("watch.state.running", { lot: running.lot, total: running.total })} />}
      {p.error && !p.active && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {p.error}
        </p>
      )}
      {p.orderNotice && p.active && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("watch.manualOrder")}
        </p>
      )}
    </section>
  );
}

/** «Pendientes de la vigilancia»: cifrados sin clave o dañados que siguen en la carpeta; se abren en un lote para resolverlos. */
export function WatchPending({ pending, onOpen, onDismiss }: { pending: PendingDoc[]; onOpen: () => void; onDismiss: () => void }) {
  const { t } = useLocale();
  if (pending.length === 0) return null;
  return (
    <section aria-label={t("watch.pending.title")} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <FileLock2 className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t("watch.pending.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("watch.pending.body", { count: pending.length })}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" size="lg" onClick={onOpen}>
          {t("watch.openPending")}
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onDismiss}>
          <X aria-hidden />
          {t("watch.pending.dismiss")}
        </Button>
      </div>
    </section>
  );
}
