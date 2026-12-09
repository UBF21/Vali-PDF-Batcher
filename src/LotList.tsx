import { FileText, Lock, TriangleAlert } from "lucide-react";
import { buildRows } from "./lots";
import { formatBytes, formatPages } from "./format";
import type { DocInfo, Plan } from "./types";

const PENDING_LABEL: Record<string, string> = {
  needsPassword: "Protegido",
  wrongPassword: "Protegido",
  corrupt: "Dañado",
  zeroPages: "0 páginas",
};

export function LotList({
  docs,
  plan,
  maxPages,
  onRemove,
}: {
  docs: DocInfo[];
  plan: Plan;
  maxPages: number | null;
  onRemove: (path: string) => void;
}) {
  const rows = buildRows(docs, plan);
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs" aria-label="Documentos por lote">
      {rows.map((r, i) => {
        if (r.kind === "cut") {
          return (
            <li key={`c${r.lot.n}`} className="flex items-center gap-3 bg-muted/50 px-4 py-2 text-xs font-medium text-brand tabular-nums">
              <span className="h-px flex-1 border-t border-dashed border-brand/40" />
              <span>
                Lote {r.lot.n} · {r.lot.pages}
                {maxPages ? `/${maxPages}` : ""} págs · ≈ {formatBytes(r.lot.estBytes)}
                {r.lot.exceeds && " · excede el límite"}
              </span>
              <span className="h-px flex-1 border-t border-dashed border-brand/40" />
            </li>
          );
        }
        const d = r.doc;
        return (
          <li key={`${d.path}${i}`} className="flex items-center gap-3 px-4 py-2 text-sm">
            {r.kind === "pending" ? (
              <Lock className="size-4 shrink-0 text-warn" aria-hidden />
            ) : (
              <FileText className="size-4 shrink-0 text-faint" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate" title={d.path}>
              {d.name}
            </span>
            {r.kind === "pending" ? (
              <span className="flex items-center gap-1 text-xs text-warn">
                <TriangleAlert className="size-3.5" aria-hidden />
                {PENDING_LABEL[d.status] ?? "Pendiente"} · no se unirá
              </span>
            ) : (
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatPages(d.pages ?? 0)} · {formatBytes(d.size)}
              </span>
            )}
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
              onClick={() => onRemove(d.path)}
              aria-label={`Quitar ${d.name}`}
            >
              Quitar
            </button>
          </li>
        );
      })}
    </ul>
  );
}
