import { CircleAlert, CircleCheck, CircleSlash, History, Search, TriangleAlert } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { HistoryControls } from "./HistoryControls";
import { HistoryDetail } from "./HistoryDetail";
import { OUTCOMES, filterEntries, type HistoryEntry, type Outcome } from "./history";
import { entryLine, outcomeLabel, profileLabel, whenLabel } from "./historySummary";
import { useLocale } from "./i18n/useLocale";
import { PageHeader } from "./PageHeader";
import { StoreNotice } from "./StoreNotice";
import type { StoreIssue } from "./versioned";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface Props {
  entries: HistoryEntry[];
  limit: number;
  issue: StoreIssue;
  onRemove: (id: string) => void;
  onClear: () => void;
  onSetLimit: (limit: number) => void;
  leading?: ReactNode;
}

const ICON = { ok: CircleCheck, warnings: TriangleAlert, failed: CircleAlert, cancelled: CircleSlash } as const;
const TONE: Record<Outcome, string> = {
  ok: "bg-success/10 text-success",
  warnings: "bg-warning/10 text-warning",
  failed: "bg-destructive/10 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
};

function EntryItem({ entry, selected, onSelect }: { entry: HistoryEntry; selected: boolean; onSelect: () => void }) {
  useLocale();
  const Icon = ICON[entry.outcome];
  return (
    <li>
      <Button variant="ghost"
        type="button"
        aria-current={selected}
        onClick={onSelect}
        className={cn(
          "h-auto justify-start whitespace-normal flex min-h-14 w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-left text-sm transition-all hover:bg-card hover:shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          selected && "border-border bg-card shadow-xs",
        )}
      >
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", TONE[entry.outcome])}>
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{outcomeLabel(entry.outcome)}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{whenLabel(entry.startedAt)}</span>
          </span>
          <span className="truncate text-xs text-muted-foreground">{profileLabel(entry)}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">{entryLine(entry)}</span>
        </span>
      </Button>
    </li>
  );
}

function Filters({ query, outcome, onQuery, onOutcome }: { query: string; outcome: Outcome | "all"; onQuery: (q: string) => void; onOutcome: (o: Outcome | "all") => void }) {
  const { t } = useLocale();
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input type="search" aria-label={t("history.search")} className="h-10 pl-9" placeholder={t("history.searchPlaceholder")} value={query} onChange={(e) => onQuery(e.target.value)} />
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Label htmlFor="historial-resultado" className="text-xs font-normal text-muted-foreground">
          {t("history.result")}
        </Label>
        <Select value={outcome} onValueChange={(v) => onOutcome(v as Outcome | "all")}>
          <SelectTrigger id="historial-resultado" aria-label={t("history.result")} className="h-10 min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("history.all")}</SelectItem>
            {OUTCOMES.map((o) => (
              <SelectItem key={o} value={o}>
                {outcomeLabel(o)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function EmptyHistory() {
  const { t } = useLocale();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 border-t p-12 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
        <History className="size-7" aria-hidden />
      </span>
      <h2 className="text-base font-semibold">{t("history.emptyTitle")}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{t("history.emptyBody")}</p>
    </div>
  );
}

/** Historial (spec §5.17): lista de ejecuciones con búsqueda y filtro por resultado, y el detalle de la elegida. */
export function HistoryView({ entries, limit, issue, onRemove, onClear, onSetLimit, leading }: Props) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState<Outcome | "all">("all");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const shown = useMemo(() => filterEntries(entries, { query, outcome }), [entries, query, outcome]);
  const selected = shown.find((e) => e.id === pickedId) ?? shown[0] ?? null;
  return (
    <>
      <div className="px-8 pt-6 pb-5 max-[900px]:px-5 max-[700px]:pt-4 max-[700px]:pb-3">
        <PageHeader title={t("history.title")} subtitle={t("history.subtitle")} leading={leading}>
          <HistoryControls limit={limit} count={entries.length} onClear={onClear} onSetLimit={onSetLimit} />
        </PageHeader>
      </div>
      <StoreNotice what="history" issue={issue} />
      {entries.length === 0 ? (
        <EmptyHistory />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[340px_minmax(0,1fr)] border-t max-[900px]:grid-cols-1 max-[900px]:grid-rows-[auto_1fr]">
          <div className="flex min-h-0 flex-col border-r bg-surface-2 max-[900px]:max-h-72 max-[900px]:border-r-0 max-[900px]:border-b">
            <Filters query={query} outcome={outcome} onQuery={setQuery} onOutcome={setOutcome} />
            <ScrollArea className="min-h-0 flex-1">
              {shown.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">{t("history.noMatch")}</p>
              ) : (
                <ul aria-label={t("history.runs")} className="flex flex-col gap-1 px-3 pb-3">
                  {shown.map((e) => (
                    <EntryItem key={e.id} entry={e} selected={e.id === selected?.id} onSelect={() => setPickedId(e.id)} />
                  ))}
                </ul>
              )}
            </ScrollArea>
          </div>
          {selected && <HistoryDetail key={selected.id} entry={selected} onRemove={onRemove} />}
        </div>
      )}
    </>
  );
}
