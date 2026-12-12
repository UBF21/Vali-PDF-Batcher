import { FileText, FolderSearch, Scissors } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { errorText, lotLabel, partsList, recutGroups, warningText, type RecutGroup } from "./recut";
import { Badge } from "@/components/ui/badge";
import { formatBytes, formatPages } from "./format";
import { IconAction } from "./ResultPaths";
import type { LotResult } from "./types";

interface Props {
  results: LotResult[];
  onReveal: (path: string) => void;
}

/** Bloque de un lote re-cortado por peso: la división, lo que pesó cada parte frente al límite y por qué se hizo. */
function RecutNote({ r, group }: { r: LotResult; group: RecutGroup }) {
  const { t, fmt } = useLocale();
  const info = r.recut;
  if (!info) return null;
  const overLimit = r.bytes > info.limitBytes;
  return (
    <div data-testid="recut-note" className="mt-1.5 flex min-w-0 flex-col gap-1 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5 text-xs">
      <p className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        <Scissors className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{t("result.recut.division", { from: r.n, parts: partsList(group) })}</span>
      </p>
      <p className={overLimit ? "text-warning tabular-nums" : "text-muted-foreground tabular-nums"}>
        {t("result.recut.partWeight", { weight: fmt.bytes(r.bytes), limit: fmt.bytes(info.limitBytes) })}
      </p>
      {info.head && <p className="text-muted-foreground">{t("result.recut.explain", { real: fmt.bytes(info.firstBytes), max: fmt.bytes(info.limitBytes) })}</p>}
    </div>
  );
}

/** Lotes generados: tarjeta compacta por lote con nombre, páginas, peso, estado y «abrir ubicación». Scroll interno si son muchos. */
export function ResultLots({ results, onReveal }: Props) {
  const { t, fmt } = useLocale();
  if (results.length === 0) return null;
  const groups = recutGroups(results);
  return (
    <ul aria-label="Lotes generados" className="flex max-h-72 min-h-0 flex-col gap-2 overflow-y-auto pr-1 max-[900px]:max-h-64">
      {results.map((r) => {
        const sealed = r.status === "sealed";
        const name = r.file ?? `Lote ${lotLabel(r.n, r.part)}`;
        const group = groups.find((g) => g.n === r.n);
        const warning = warningText(r);
        return (
          <li key={`${r.n}-${r.part ?? 1}`} className="flex min-w-0 items-center gap-3 rounded-lg border bg-background/60 px-3 py-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <FileText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={name}>
                {name}
              </p>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {sealed ? `${formatPages(r.pages)} · ${formatBytes(r.bytes)}` : (errorText(r) ?? "No se pudo sellar")}
              </p>
              {group && r.recut && <RecutNote r={r} group={group} />}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Badge variant={sealed ? (warning ? "outline" : "secondary") : "destructive"}>
                {sealed ? (warning ? "Con aviso" : "Sellado") : "Falló"}
              </Badge>
              {r.recut && (
                <Badge variant="outline" className="gap-1 border-primary/40 text-primary" title={t("result.recut.title", { real: fmt.bytes(r.recut.firstBytes), max: fmt.bytes(r.recut.limitBytes) })}>
                  <Scissors className="size-3" aria-hidden />
                  {t("result.recut.badge")}
                </Badge>
              )}
            </div>
            {sealed && r.output && (
              <IconAction label="Abrir ubicación" onClick={() => onReveal(r.output as string)}>
                <FolderSearch aria-hidden />
              </IconAction>
            )}
          </li>
        );
      })}
    </ul>
  );
}
