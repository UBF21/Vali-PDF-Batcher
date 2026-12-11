import { FileText, FolderSearch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatBytes, formatPages } from "./format";
import { IconAction } from "./ResultPaths";
import type { LotResult } from "./types";

interface Props {
  results: LotResult[];
  onReveal: (path: string) => void;
}

/** Lotes generados: tarjeta compacta por lote con nombre, páginas, peso, estado y «abrir ubicación». Scroll interno si son muchos. */
export function ResultLots({ results, onReveal }: Props) {
  if (results.length === 0) return null;
  return (
    <ul aria-label="Lotes generados" className="flex max-h-72 min-h-0 flex-col gap-2 overflow-y-auto pr-1 max-[900px]:max-h-64">
      {results.map((r) => {
        const sealed = r.status === "sealed";
        const name = r.file ?? `Lote ${r.n}`;
        return (
          <li key={r.n} className="flex min-w-0 items-center gap-3 rounded-lg border bg-background/60 px-3 py-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <FileText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={name}>
                {name}
              </p>
              <p className="truncate text-xs text-muted-foreground tabular-nums">
                {sealed ? `${formatPages(r.pages)} · ${formatBytes(r.bytes)}` : (r.error ?? "No se pudo sellar")}
              </p>
            </div>
            <Badge variant={sealed ? (r.warning ? "outline" : "secondary") : "destructive"}>
              {sealed ? (r.warning ? "Con aviso" : "Sellado") : "Falló"}
            </Badge>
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
