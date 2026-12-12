import { FileText, FolderOpen, Scissors, Trash2 } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { lotLabel } from "./recut";
import { useState } from "react";
import { api } from "./api";
import { describeError } from "./errors";
import { formatBytes, formatPages } from "./format";
import type { HistoryEntry, HistoryLot } from "./history";
import { OUTCOME_LABEL, durationLabel, entryLine, lotStatusLabel, profileLabel, whenLabel } from "./historySummary";
import { leftOutReason } from "./labels";
import { ConfirmDialog } from "./ConfirmDialog";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";

const baseName = (p: string): string => p.split(/[/\\]/).pop() ?? p;
const ORIGINALS = { copy: "copiados", move: "movidos" } as const;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words tabular-nums">{children}</dd>
    </div>
  );
}

function LotRow({ lot, onReveal }: { lot: HistoryLot; onReveal: (path: string) => void }) {
  const { t, fmt } = useLocale();
  const name = lot.file ? baseName(lot.file) : `Lote ${lotLabel(lot.n, lot.part)}`;
  const problem = lot.error ?? lot.warning;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium" title={lot.file ?? undefined}>
          {name}
        </div>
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
      </div>
      {lot.file && (
        <Button type="button" variant="outline" size="lg" aria-label={`Abrir ubicación de ${name}`} onClick={() => onReveal(lot.file!)}>
          <FolderOpen aria-hidden />
          Abrir ubicación
        </Button>
      )}
    </li>
  );
}

function Facts({ entry }: { entry: HistoryEntry }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-6 gap-y-3 rounded-xl border bg-card p-4">
      <Fact label="Resultado">{OUTCOME_LABEL[entry.outcome]}</Fact>
      <Fact label="Perfil">{profileLabel(entry)}</Fact>
      <Fact label="Duración">{durationLabel(entry.durationMs)}</Fact>
      <Fact label="Resumen">{entryLine(entry)}</Fact>
      <Fact label="Destino">{entry.destination}</Fact>
      {entry.originals && (
        <Fact label="Originales">
          {ORIGINALS[entry.originals.mode as "copy" | "move"]} a {entry.originals.dir}
        </Fact>
      )}
    </dl>
  );
}

/** Acciones sobre una ejecución: abrir su carpeta, ver su reporte o borrarla del registro. */
function DetailActions({ entry, onOpen, onDelete }: { entry: HistoryEntry; onOpen: (task: () => Promise<unknown>, what: string) => void; onDelete: () => void }) {
  const report = entry.reports.find((r) => r.kind === "report");
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="lg" onClick={() => onOpen(() => api.openPath(entry.destination), "la carpeta")}>
        <FolderOpen aria-hidden />
        Abrir carpeta de destino
      </Button>
      {report && (
        <Button type="button" variant="outline" size="lg" onClick={() => onOpen(() => api.revealPath(report.path), "la ubicación")}>
          <FileText aria-hidden />
          Ver reporte
        </Button>
      )}
      <Button type="button" variant="outline" size="lg" className="text-destructive" onClick={onDelete}>
        <Trash2 aria-hidden />
        Borrar esta ejecución
      </Button>
    </div>
  );
}

function Lists({ entry, onReveal }: { entry: HistoryEntry; onReveal: (path: string) => void }) {
  return (
    <>
      {entry.lots.length > 0 && (
        <ul aria-label="Lotes" className="divide-y overflow-hidden rounded-xl border bg-card">
          {entry.lots.map((l) => (
            <LotRow key={l.n} lot={l} onReveal={onReveal} />
          ))}
        </ul>
      )}
      {entry.pending.length > 0 && (
        <ul aria-label="Pendientes" className="divide-y overflow-hidden rounded-xl border bg-card">
          {entry.pending.map((p, i) => (
            <li key={`${p.name}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="min-w-0 truncate" title={p.name}>
                {p.name}
              </span>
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
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const open = async (task: () => Promise<unknown>, what: string) => {
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(`No se pudo abrir ${what}: ${describeError(e)}`);
    }
  };
  return (
    <ScrollArea className="min-h-0">
      <section aria-label="Detalle de la ejecución" className="flex flex-col gap-5 p-6 max-[900px]:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="min-w-0 text-lg font-semibold tabular-nums">{whenLabel(entry.startedAt)}</h2>
          <DetailActions entry={entry} onOpen={open} onDelete={() => setDeleting(true)} />
        </div>
        <div aria-live="polite">
          {error && (
            <p role="alert" className="text-sm break-words text-muted-foreground">
              {error}
            </p>
          )}
        </div>
        {entry.note && <p className="rounded-lg border bg-muted px-4 py-2 text-sm break-words">{entry.note}</p>}
        <Facts entry={entry} />
        <Lists entry={entry} onReveal={(p) => open(() => api.revealPath(p), "la ubicación")} />
      </section>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="¿Borrar esta ejecución del historial?"
        description="Solo se elimina el registro. Los lotes, los reportes y tus originales no se tocan."
        keep="Conservar"
        confirm="Borrar"
        onConfirm={() => onRemove(entry.id)}
      />
    </ScrollArea>
  );
}
