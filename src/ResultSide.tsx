import { CircleAlert, FileText, FolderInput, Scissors, TriangleAlert, type LucideIcon } from "lucide-react";
import i18next from "i18next";
import { partsList, recutGroups } from "./recut";
import { formatBytes } from "./format";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { leftOutReason } from "./labels";
import { PathRow } from "./ResultPaths";
import { firstFailure, lotWarnings, originalsSummary, reportErrors, reportFileNames } from "./report";
import type { Finished, LeftOut, OriginalsMode } from "./types";

const PARTICIPLE = { copy: ["copiado", "copiados"], move: ["movido", "movidos"], keep: ["", ""] } as const;
const INFINITIVE = { copy: "copiar", move: "mover", keep: "" } as const;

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
  const originals = originalsSummary(finished);
  const saved = reportFileNames(finished);
  const done = originals?.done ?? 0;
  if (done === 0 && saved.length === 0) return null;
  const one = saved.length === 1 ? "Reporte guardado" : "Reportes guardados";
  const verb = originals ? `${done} ${done === 1 ? "original" : "originales"} ${PARTICIPLE[originals.mode][done === 1 ? 0 : 1]}` : "";
  return (
    <ul aria-label="Rutas" className="flex flex-col gap-2">
      {originals && done > 0 && (
        <PathRow icon={FolderInput} label={verb} full={`${verb} a ${originals.dir}`} path={originals.dir} onOpen={() => onOpen(originals.dir)} onCopyError={onCopyError} />
      )}
      {saved.length > 0 && finished.reports && (
        <PathRow
          icon={FileText}
          label={one}
          full={`${one} en ${finished.reports.dir}: ${saved.join(", ")}`}
          path={finished.reports.dir}
          onOpen={() => onOpen(finished.reports?.dir ?? dest)}
          onCopyError={onCopyError}
        />
      )}
    </ul>
  );
}

function OriginalFailures({ finished }: { finished: Finished }) {
  const o = originalsSummary(finished);
  if (!o || o.failures.length === 0) return null;
  const n = o.failures.length;
  return (
    <div className="text-sm text-muted-foreground">
      <Note>
        {n} {n === 1 ? "original no se pudo" : "originales no se pudieron"} {INFINITIVE[o.mode]} y se {n === 1 ? "quedó" : "quedaron"} donde {n === 1 ? "estaba" : "estaban"}.
      </Note>
      <ul aria-label={`Originales que no se pudieron ${INFINITIVE[o.mode]}`} className="mt-1 flex flex-col gap-1 pl-6">
        {o.failures.map((f) => (
          <li key={f.name} className="break-words">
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
  if (leftOut.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="size-4 text-warning" aria-hidden />
        Pendientes que quedaron fuera
        <Badge variant="outline" className="tabular-nums">
          {leftOut.length}
        </Badge>
      </h3>
      <ul aria-label="Pendientes que quedaron fuera" className="flex max-h-48 flex-col gap-1.5 overflow-y-auto text-sm">
        {leftOut.map((l) => (
          <li key={l.path} className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate" title={l.name}>
              {l.name}
            </span>
            <span className={cn("shrink-0 text-xs", l.status === "needsPassword" || l.status === "wrongPassword" ? "text-warning" : "text-muted-foreground")}>
              {leftOutReason(l.status)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Columna lateral: rutas, motivos y avisos, y pendientes que quedaron fuera. */
export function ResultSide(props: Props) {
  const { finished, leftOut } = props;
  const reason = finished.error != null ? null : firstFailure(finished);
  return (
    <>
      <Paths {...props} />
      {reason && (
        <Note icon={CircleAlert} warn={false}>
          {reason}
        </Note>
      )}
      <Recuts finished={finished} />
      <OriginalFailures finished={finished} />
      {reportErrors(finished).map((e) => (
        <Note key={e}>Reporte automático: {e}</Note>
      ))}
      {lotWarnings(finished).map((w) => (
        <Note key={w}>{w}</Note>
      ))}
      {finished.cancelled && <p className="text-sm text-muted-foreground">Los originales no se tocaron.</p>}
      <Pending leftOut={leftOut} />
    </>
  );
}
