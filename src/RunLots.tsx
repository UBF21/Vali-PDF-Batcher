import { CircleCheck, CircleX, Clock, Loader, Pause, SkipForward } from "lucide-react";
import i18next from "i18next";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatBytes, formatPages } from "./format";
import type { RunLotStatus, RunLotView } from "./runModel";

const LOOK: Record<RunLotStatus, { label: string; variant: "outline" | "default" | "secondary" | "destructive"; box: string }> = {
  pending: { label: "Pendiente", variant: "outline", box: "bg-muted text-muted-foreground" },
  active: { label: "Uniendo", variant: "default", box: "bg-primary/10 text-primary" },
  paused: { label: "Pausado", variant: "outline", box: "bg-warning/15 text-warning" },
  sealed: { label: "Sellado", variant: "secondary", box: "bg-success/15 text-success" },
  skipped: { label: "Omitido", variant: "outline", box: "bg-muted text-muted-foreground" },
  failed: { label: "Falló", variant: "destructive", box: "bg-destructive/15 text-destructive" },
};

function StatusIcon({ status }: { status: RunLotStatus }) {
  const cls = "size-4";
  if (status === "sealed") return <CircleCheck className={cls} aria-hidden />;
  if (status === "failed") return <CircleX className={cls} aria-hidden />;
  if (status === "skipped") return <SkipForward className={cls} aria-hidden />;
  if (status === "paused") return <Pause className={cls} aria-hidden />;
  if (status === "active") return <Loader className={cn(cls, "motion-safe:animate-spin")} aria-hidden />;
  return <Clock className={cls} aria-hidden />;
}

const isLive = (s: RunLotStatus) => s === "active" || s === "paused";

function detailOf(l: RunLotView): string {
  if (l.status === "failed") return "No se pudo sellar";
  if (l.status === "skipped") return "Ya existía; no se unió";
  if (l.extra && l.pages === 0) return i18next.t("run.continuation", { n: l.n });
  return `${formatPages(l.pages)}${l.bytes > 0 ? ` · ${formatBytes(l.bytes)}` : ""}`;
}

/** Barra fina decorativa de las páginas del lote en curso (la accesible es la global). */
function LotBar({ frac }: { frac: number }) {
  return (
    <div aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
      <div
        className="h-full origin-left bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ transform: `scaleX(${frac})` }}
      />
    </div>
  );
}

interface CardProps {
  lot: RunLotView;
  pagesInLot: number;
  innerRef?: (el: HTMLLIElement | null) => void;
}

/** Tarjeta de un lote con su estado; el lote en curso lleva además una barra fina de sus páginas. */
function LotCard({ lot, pagesInLot, innerRef }: CardProps) {
  const look = LOOK[lot.status];
  const live = isLive(lot.status);
  const frac = lot.pages > 0 ? Math.min(1, pagesInLot / lot.pages) : 0;
  return (
    <li
      ref={innerRef}
      data-status={lot.status}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border bg-background/60 px-3 py-2.5",
        live && "border-primary/50 bg-primary/5",
        lot.status === "failed" && "border-destructive/40",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-md", look.box)}>
          <StatusIcon status={lot.status} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">Lote {lot.label ?? lot.n}</p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">{detailOf(lot)}</p>
        </div>
        <Badge variant={look.variant}>{lot.recutting ? i18next.t("run.recutBadge") : look.label}</Badge>
      </div>
      {live && <LotBar frac={frac} />}
    </li>
  );
}

/** Lotes del plan como tarjetas con su estado en vivo. Scroll propio; el lote en curso se mantiene a la vista. */
export function RunLots({ lots, pagesInLot }: { lots: RunLotView[]; pagesInLot: number }) {
  const activeRef = useRef<HTMLLIElement | null>(null);
  const active = lots.find((l) => isLive(l.status));
  const activeN = active ? `${active.n}-${active.part ?? 1}` : undefined;
  useEffect(() => {
    // Solo desplaza la propia lista (scrollIntoView arrastraría también el cuerpo de la unión).
    const el = activeRef.current;
    const ul = el?.parentElement;
    if (!el || !ul) return;
    const bottom = el.offsetTop + el.offsetHeight;
    if (el.offsetTop < ul.scrollTop) ul.scrollTop = el.offsetTop;
    else if (bottom > ul.scrollTop + ul.clientHeight) ul.scrollTop = bottom - ul.clientHeight;
  }, [activeN]);
  if (lots.length === 0) return null;
  return (
    <ul data-slot="run-lots" aria-label="Lotes de la unión" className="relative flex min-h-0 flex-col gap-2 overflow-y-auto pr-1">
      {lots.map((l) => (
        <LotCard
          key={`${l.n}-${l.part ?? 1}`}
          lot={l}
          pagesInLot={pagesInLot}
          innerRef={isLive(l.status) ? (el) => void (activeRef.current = el) : undefined}
        />
      ))}
    </ul>
  );
}
