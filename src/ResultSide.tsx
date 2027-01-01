import { CircleAlert, FileText, FolderInput, Scissors, TriangleAlert, type LucideIcon } from "lucide-react";
import i18next from "i18next";
import { useLocale } from "./i18n/useLocale";
import { partsList, recutGroups } from "./recut";
import { formatBytes } from "./format";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TextTip } from "@/components/Hint";
import { cn } from "@/lib/utils";
import { leftOutReason } from "./labels";
import { PathRow } from "./ResultPaths";
import { TechDetail } from "./TechDetail";
import { firstFailure, firstFailureDetail, lotWarnings, originalsSummary, reportErrors, reportFileNames } from "./report";
import type { Finished, LeftOut, OriginalsMode } from "./types";

const ORIGINAL_DONE = { copy: "result.paths.original.copy", move: "result.paths.original.move", keep: "result.paths.original.copy" } as const;

const Note = ({ icon: Icon = TriangleAlert, warn = true, children }: { icon?: LucideIcon; warn?: boolean; children: React.ReactNode }) => (
  <p className="flex items-start gap-2 text-sm text-muted-foreground break-words">
    <Icon className={cn("mt-0.5 size-4 shrink-0", warn && "text-warning")} aria-hidden />
    <span>{children}</span>
  </p>
);

interface Props {
  finished: Finished;
  dest: string;
  leftOut: LeftOut[];
  originalsMode: OriginalsMode;
  onOpen: (path: string) => void;
  onCopyError: () => void;
}

/** ¿Hay algo que mostrar en la columna lateral? (rutas, avisos o pendientes). */
export function hasSideContent(f: Finished, leftOutCount: number): boolean {
  const o = originalsSummary(f);
  const reason = f.error == null && f.results.some((r) => r.status === "failed");
  const untouched = f.cancelled;
  const notes = reportErrors(f).length + lotWarnings(f).length + recutGroups(f.results).length;
  return leftOutCount > 0 || reason || untouched || notes > 0 || reportFileNames(f).length > 0 || (o != null && (o.done > 0 || o.failures.length > 0));
}

function Paths({ finished, dest, onOpen, onCopyError }: Pick<Props, "finished" | "dest" | "onOpen" | "onCopyError">) {
  const { t } = useLocale();
  const originals = originalsSummary(finished);
  const saved = reportFileNames(finished);
  const done = originals?.done ?? 0;
  if (done === 0 && saved.length === 0) return null;
  const one = t("result.paths.reportSaved", { count: saved.length });
  const verb = originals ? t(ORIGINAL_DONE[originals.mode], { count: done }) : "";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-sm font-semibold">{t("result.paths.title")}</h3>
      <ul aria-label={t("result.paths.aria")} className="flex flex-col gap-2">
      {originals && done > 0 && (
        <PathRow icon={FolderInput} label={verb} full={t("result.paths.originalsFull", { verb, dir: originals.dir })} path={originals.dir} onOpen={() => onOpen(originals.dir)} onCopyError={onCopyError} />
      )}
      {saved.length > 0 && finished.reports && (
        <PathRow
          icon={FileText}
          label={one}
          full={t("result.paths.reportsFull", { label: one, dir: finished.reports.dir, files: saved.join(", ") })}
          path={finished.reports.dir}
          onOpen={() => onOpen(finished.reports?.dir ?? dest)}
          onCopyError={onCopyError}
        />
      )}
      </ul>
    </div>
  );
}

function OriginalFailures({ finished }: { finished: Finished }) {
  const { t } = useLocale();
  const o = originalsSummary(finished);
  if (!o || o.failures.length === 0) return null;
  const n = o.failures.length;
  const mode = o.mode === "move" ? "move" : "copy";
  return (
    <div className="text-sm text-muted-foreground">
      <Note>
        {t(`result.origFail.${mode}`, { count: n })}
      </Note>
      <ul aria-label={t(`result.origFail.aria.${mode}`)} className="mt-1 flex flex-col gap-1 pl-6">
        {o.failures.map((f, i) => (
          <li key={`${f.name}-${i}`} className="break-words">
            <span className="font-medium">{f.name}</span>: {f.error}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Los lotes que pesaron más que el límite y se dividieron: de dónde salieron, qué pesaban y en qué quedaron. No es un aviso. */
function Recuts({ finished }: { finished: Finished }) {
  const groups = recutGroups(finished.results);
  if (groups.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Scissors className="size-4 text-primary" aria-hidden />
        {i18next.t("result.recut.sectionTitle")}
      </h3>
      <ul aria-label={i18next.t("result.recut.sectionTitle")} className="flex flex-col gap-1 text-sm text-muted-foreground tabular-nums">
        {groups.map((g) => (
          <li key={g.n}>{i18next.t("result.recut.line", { from: g.n, parts: partsList(g), real: formatBytes(g.firstBytes), max: formatBytes(g.limitBytes) })}</li>
        ))}
      </ul>
    </div>
  );
}

function Pending({ leftOut }: { leftOut: LeftOut[] }) {
  const { t } = useLocale();
  if (leftOut.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="size-4 text-warning" aria-hidden />
        {t("result.pending.title")}
        <Badge variant="outline" className="tabular-nums">
          {leftOut.length}
        </Badge>
      </h3>
      <ScrollArea className="*:data-[slot=scroll-area-viewport]:max-h-48">
        <ul aria-label={t("result.pending.title")} className="flex flex-col gap-1.5 pr-3 text-sm">
          {leftOut.map((l) => (
            <li key={l.path} className="flex min-w-0 items-baseline gap-2">
              <TextTip className="min-w-0 truncate">{l.name}</TextTip>
              <span className={cn("shrink-0 text-xs", l.status === "needsPassword" || l.status === "wrongPassword" ? "text-warning" : "text-muted-foreground")}>
                {leftOutReason(l.status)}
              </span>
            </li>
          ))}
        </ul>
      </ScrollArea>
    </div>
  );
}

/** Columna lateral: rutas, motivos y avisos, y pendientes que quedaron fuera. */
export function ResultSide(props: Props) {
  const { t } = useLocale();
  const { finished, leftOut } = props;
  const reason = finished.error != null ? null : firstFailure(finished);
  const reasonDetail = finished.error != null ? null : firstFailureDetail(finished);
  return (
    <>
      <Paths {...props} />
      {reason && (
        <div data-testid="failure-reason" role="alert" className="flex flex-col gap-1.5">
          <p className="flex items-start gap-2 text-sm font-medium text-destructive break-words">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{reason}</span>
          </p>
          {reasonDetail && <TechDetail raw={reasonDetail} className="pl-6" />}
        </div>
      )}
      <Recuts finished={finished} />
      <OriginalFailures finished={finished} />
      {reportErrors(finished).map((e, i) => (
        <Note key={`${e}-${i}`}>{t("result.autoReport", { error: e })}</Note>
      ))}
      {lotWarnings(finished).map((w, i) => (
        <Note key={`${w}-${i}`}>{w}</Note>
      ))}
      {finished.cancelled && <p className="text-sm text-muted-foreground">{t("result.untouched")}</p>}
      <Pending leftOut={leftOut} />
    </>
  );
}
