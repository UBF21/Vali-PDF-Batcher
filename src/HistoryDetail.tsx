import { FileText, FolderOpen, Scissors, Trash2 } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { lotLabel, techDetail } from "./recut";
import { TechDetail } from "./TechDetail";
import { useState } from "react";
import { api } from "./api";
import { describeError } from "./errors";
import { formatBytes, formatPages } from "./format";
import { lotProblem, noteLabel, type HistoryEntry, type HistoryLot } from "./history";
import { durationLabel, entryLine, lotStatusLabel, outcomeLabel, profileLabel, whenLabel } from "./historySummary";
import { leftOutReason } from "./labels";
import { ConfirmDialog } from "./ConfirmDialog";
import { Button } from "@/components/ui/button";
import { TextTip } from "@/components/Hint";
import { ScrollArea } from "@/components/ui/scroll-area";

const baseName = (p: string): string => p.split(/[/\\]/).pop() ?? p;
const ORIGINALS = { copy: "history.detail.originalsCopy", move: "history.detail.originalsMove" } as const;

type WhatKey = "history.detail.whatFolder" | "history.detail.whatLocation";

/** `dynamic`: dato que cambia de una corrida a otra (duración, rutas); la comparación visual lo tapa (`data-vr-mask`). */
function Fact({ label, children, dynamic = false }: { label: string; children: React.ReactNode; dynamic?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words tabular-nums" data-vr-mask={dynamic ? "" : undefined}>
        {children}
      </dd>
    </div>
  );
}

function LotRow({ lot, onReveal }: { lot: HistoryLot; onReveal: (path: string) => void }) {
  const { t, fmt } = useLocale();
  const name = lot.file ? baseName(lot.file) : t("history.lotName", { label: lotLabel(lot.n, lot.part) });
  const problem = lotProblem(lot);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1">
        <TextTip as="div" className="truncate text-sm font-medium" tip={lot.file ?? undefined}>
          {name}
        </TextTip>
        <div className="text-xs text-muted-foreground tabular-nums">
          {lotStatusLabel(lot.status)}
          {lot.file && ` · ${formatPages(lot.pages)} · ${formatBytes(lot.bytes)}`}
        </div>
        {lot.recut && (
          <div data-testid="history-recut" className="mt-0.5 flex items-center gap-1.5 text-xs text-primary">
            <Scissors className="size-3.5 shrink-0" aria-hidden />
            {t("result.recut.history", { part: lotLabel(lot.n, lot.part) })} · {t("result.recut.partWeight", { weight: fmt.bytes(lot.bytes), limit: fmt.bytes(lot.recut.limitBytes) })}
          </div>
        )}
        {problem && <div className="text-xs break-words text-muted-foreground">{problem}</div>}
        {techDetail(lot.errorMsg) && <TechDetail raw={techDetail(lot.errorMsg) ?? ""} className="mt-0.5" />}
      </div>
      {lot.file && (
        <Button type="button" variant="outline" size="lg" aria-label={t("history.detail.openLocationOf", { name })} onClick={() => onReveal(lot.file!)}>
          <FolderOpen aria-hidden />
          {t("history.detail.openLocation")}
        </Button>
      )}
    </li>
  );
}

function Facts({ entry }: { entry: HistoryEntry }) {
  const { t } = useLocale();
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-6 gap-y-3 rounded-xl border bg-card p-4">
      <Fact label={t("history.result")}>{outcomeLabel(entry.outcome)}</Fact>
      <Fact label={t("history.detail.profile")}>{profileLabel(entry)}</Fact>
      <Fact label={t("history.detail.duration")} dynamic>
        {durationLabel(entry.durationMs)}
      </Fact>
      <Fact label={t("history.detail.summary")}>{entryLine(entry)}</Fact>
      <Fact label={t("history.detail.destination")} dynamic>
        {entry.destination}
      </Fact>
      {entry.originals && (
        <Fact label={t("history.detail.originals")} dynamic>
          {t(ORIGINALS[entry.originals.mode as "copy" | "move"], { dir: entry.originals.dir })}
        </Fact>
      )}
    </dl>
  );
}

/** Acciones sobre una ejecución: abrir su carpeta, ver su reporte o borrarla del registro. */
function DetailActions({ entry, onOpen, onDelete }: { entry: HistoryEntry; onOpen: (task: () => Promise<unknown>, what: WhatKey) => void; onDelete: () => void }) {
  const { t } = useLocale();
  const report = entry.reports.find((r) => r.kind === "report");
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="lg" onClick={() => onOpen(() => api.openPath(entry.destination), "history.detail.whatFolder")}>
        <FolderOpen aria-hidden />
        {t("history.detail.openDestination")}
      </Button>
      {report && (
        <Button type="button" variant="outline" size="lg" onClick={() => onOpen(() => api.revealPath(report.path), "history.detail.whatLocation")}>
          <FileText aria-hidden />
          {t("history.detail.viewReport")}
        </Button>
      )}
      <Button type="button" variant="outline" size="lg" className="text-destructive" onClick={onDelete}>
        <Trash2 aria-hidden />
        {t("history.detail.deleteRun")}
      </Button>
    </div>
  );
}

function Lists({ entry, onReveal }: { entry: HistoryEntry; onReveal: (path: string) => void }) {
  const { t } = useLocale();
  return (
    <>
      {entry.lots.length > 0 && (
        <ul aria-label={t("history.detail.lots")} className="divide-y overflow-hidden rounded-xl border bg-card">
          {entry.lots.map((l) => (
            <LotRow key={l.n} lot={l} onReveal={onReveal} />
          ))}
        </ul>
      )}
      {entry.pending.length > 0 && (
        <ul aria-label={t("history.detail.pending")} className="divide-y overflow-hidden rounded-xl border bg-card">
          {entry.pending.map((p, i) => (
            <li key={`${p.name}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
              <TextTip className="min-w-0 truncate">{p.name}</TextTip>
              <span className="shrink-0 text-xs text-muted-foreground">{leftOutReason(p.status)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Detalle de una ejecución: resultado, lotes con su archivo, pendientes y accesos a la carpeta y al reporte. */
export function HistoryDetail({ entry, onRemove }: { entry: HistoryEntry; onRemove: (id: string) => void }) {
  const { t } = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const open = async (task: () => Promise<unknown>, what: WhatKey) => {
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(t("history.detail.openFailed", { what: t(what), error: describeError(e) }));
    }
  };
  return (
    <ScrollArea className="min-h-0">
      <section aria-label={t("history.detail.section")} className="flex flex-col gap-5 p-6 max-[900px]:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="min-w-0 text-lg font-semibold tabular-nums" data-vr-mask="">
            {whenLabel(entry.startedAt)}
          </h2>
          <DetailActions entry={entry} onOpen={open} onDelete={() => setDeleting(true)} />
        </div>
        <div aria-live="polite">
          {error && (
            <p role="alert" className="text-sm break-words text-muted-foreground">
              {error}
            </p>
          )}
        </div>
        {entry.note && <p className="rounded-lg border bg-muted px-4 py-2 text-sm break-words">{noteLabel(entry.note)}</p>}
        <Facts entry={entry} />
        <Lists entry={entry} onReveal={(p) => open(() => api.revealPath(p), "history.detail.whatLocation")} />
      </section>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("history.detail.deleteTitle")}
        description={t("history.detail.deleteDesc")}
        keep={t("history.detail.keep")}
        confirm={t("history.detail.delete")}
        onConfirm={() => onRemove(entry.id)}
      />
    </ScrollArea>
  );
}
