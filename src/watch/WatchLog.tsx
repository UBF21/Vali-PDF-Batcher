import { FolderOpen, History } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "../api";
import { describeError } from "../errors";
import { whenLabel } from "../historySummary";
import { useLocale } from "../i18n/useLocale";
import type { WatchLogEntry } from "./types";

function LogRow({ entry, onShowHistory }: { entry: WatchLogEntry; onShowHistory: () => void }) {
  const { t } = useLocale();
  const open = () => void api.openPath(entry.dest).catch((e) => toast.error(describeError(e)));
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
      <span className="min-w-0 text-sm tabular-nums">
        {t("watch.log.row", { time: whenLabel(entry.at), pdfs: entry.pdfs, lots: entry.lots, result: t(`watch.log.result.${entry.result}`) })}
      </span>
      <span className="flex items-center gap-1">
        {entry.dest && (
          <Button type="button" variant="ghost" size="sm" onClick={open}>
            <FolderOpen aria-hidden />
            {t("watch.log.openFolder")}
          </Button>
        )}
        {entry.historyId && (
          <Button type="button" variant="ghost" size="sm" onClick={onShowHistory}>
            <History aria-hidden />
            {t("watch.log.history")}
          </Button>
        )}
      </span>
    </li>
  );
}

/** Registro de las últimas ejecuciones automáticas (las 20 más recientes, la más nueva arriba). */
export function WatchLog({ log, onShowHistory }: { log: WatchLogEntry[]; onShowHistory: () => void }) {
  const { t } = useLocale();
  const rows = [...log].reverse();
  return (
    <section aria-label={t("watch.log.title")} className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <h2 className="border-b bg-muted/40 px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("watch.log.title")}</h2>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{t("watch.log.empty")}</p>
      ) : (
        <ul className="divide-y">
          {rows.map((e) => (
            <LogRow key={`${e.runId}-${e.at}`} entry={e} onShowHistory={onShowHistory} />
          ))}
        </ul>
      )}
    </section>
  );
}
