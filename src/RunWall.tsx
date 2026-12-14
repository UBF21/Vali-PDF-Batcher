import { Check, Lock, X } from "lucide-react";
import { memo, useMemo } from "react";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";
import type { RunLotStatus, RunLotView } from "./runModel";
import { useBoxSize } from "./useBoxSize";
import { wallLayout } from "./wallLayout";

interface ColProps {
  n: number;
  docs: number;
  /** Índice global del primer documento del lote. */
  first: number;
  done: number;
  status: RunLotStatus;
  numbered: boolean;
  rows: number;
  width: number;
  tileW: number;
  tileH: number;
  gap: number;
}

const HEAD: Record<RunLotStatus, string> = {
  pending: "text-muted-foreground",
  active: "bg-primary text-primary-foreground font-semibold",
  paused: "bg-warning/20 text-warning font-semibold",
  sealed: "bg-success/15 text-success",
  skipped: "text-muted-foreground line-through",
  failed: "bg-destructive/15 text-destructive",
};

/** Con recuadros de menos de 4 px no cabe un borde: el relleno hace de color (más fuerte para que se vea). */
function tileLook(i: number, done: number, live: boolean, status: RunLotStatus, small: boolean): string {
  if (small) return i < done ? "bg-success" : live ? "bg-primary" : status === "failed" ? "bg-destructive/60" : "bg-border";
  if (i < done) return "border-success/40 bg-success/15";
  if (live) return "border-primary bg-primary/15 shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_28%,transparent)]";
  return status === "failed" ? "border-destructive/50 bg-destructive/10" : "border-border bg-card";
}

/** Columna de un lote: cabecera con su número y un recuadro por documento (se apaga al unirse). Memoizada: solo se repinta si cambia. */
const Column = memo(function Column({ n, docs, first, done, status, numbered, rows, width, tileW, tileH, gap }: ColProps) {
  const live = status === "active" || status === "paused";
  return (
    <li data-lot={n} data-status={status} style={{ width }} className="flex shrink-0 flex-col items-center gap-1">
      {numbered && (
        <span
          style={{ width: Math.min(20, width) }}
          className={cn("grid h-5 place-items-center rounded-full text-[11px] leading-none tabular-nums transition-colors duration-200", width < 20 && "text-[10px]", HEAD[status])}
        >
          {status === "sealed" ? <Check className={width < 20 ? "size-2.5" : "size-3"} strokeWidth={3} aria-hidden /> : status === "failed" ? <X className={width < 20 ? "size-2.5" : "size-3"} strokeWidth={3} aria-hidden /> : n}
        </span>
      )}
      <div className="grid" style={{ gridAutoFlow: "column", gridTemplateRows: `repeat(${rows}, ${tileH}px)`, gridAutoColumns: `${tileW}px`, gap }}>
        {Array.from({ length: docs }, (_, i) => (
          <span
            key={i}
            data-doc={first + i}
            data-state={i < done ? "done" : live ? "live" : "wait"}
            style={{ borderRadius: Math.min(tileH / 2, Math.max(2, Math.round(tileH / 8))) }}
            className={cn("run-tile", tileH >= 4 && "border", tileLook(i, done, live, status, tileH < 4))}
          />
        ))}
      </div>
    </li>
  );
});

/** Muro de documentos: una columna por lote y un recuadro por PDF, del tamaño que mejor llena el espacio. Decorativo. */
export function RunWall({ lots, docsDone, pending }: { lots: RunLotView[]; docsDone: number; pending: number }) {
  const { t } = useLocale();
  const { ref, width, height } = useBoxSize<HTMLDivElement>();
  const shape = lots.map((l) => l.docs).join(",");
  const layout = useMemo(() => wallLayout(shape ? shape.split(",").map(Number) : [], width, height), [shape, width, height]);
  let first = 0;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col px-3 pt-3">
      <div ref={ref} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <ul data-testid="run-wall" data-tile={layout.tileH} className="flex items-start justify-center" style={{ gap: layout.colGap }}>
          {lots.map((l, k) => {
            const f = first;
            first += l.docs;
            const c = layout.columns[k];
            return (
              <Column
                key={l.n}
                n={l.n}
                docs={l.docs}
                first={f}
                done={l.status === "failed" || l.status === "skipped" ? 0 : Math.max(0, Math.min(l.docs, docsDone - f))}
                status={l.status}
                numbered={layout.numbered}
                rows={c.rows}
                width={c.width}
                tileW={layout.tileW}
                tileH={layout.tileH}
                gap={layout.gap}
              />
            );
          })}
        </ul>
      </div>
      {pending > 0 && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-warning">
          <Lock className="size-3" aria-hidden />
          {t("run.wall.attention", { count: pending })}
        </p>
      )}
    </div>
  );
}
