import { CircleCheck, CircleX, Clock, Loader, Pause, SkipForward } from "lucide-react";
import i18next from "i18next";
import { useEffect, useMemo, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useLocale } from "./i18n/useLocale";
import { formatBytes, formatPages } from "./format";
import { activityOrder, lotKey } from "./runActivity";
import type { RunLotStatus, RunLotView } from "./runModel";
import { RUN_TIMING } from "./runPace";
import { useFlip } from "./useFlip";
import { useReducedMotion } from "./useReducedMotion";

const LOOK: Record<RunLotStatus, { variant: "outline" | "default" | "secondary" | "destructive"; box: string }> = {
  pending: { variant: "outline", box: "bg-muted text-muted-foreground" },
  active: { variant: "default", box: "bg-primary/10 text-primary" },
  paused: { variant: "outline", box: "bg-warning/15 text-warning" },
  sealed: { variant: "secondary", box: "bg-success/15 text-success" },
  skipped: { variant: "outline", box: "bg-muted text-muted-foreground" },
  failed: { variant: "destructive", box: "bg-destructive/15 text-destructive" },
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
  if (l.status === "failed") return i18next.t("run.detail.failed");
  if (l.status === "skipped") return i18next.t("run.detail.skipped");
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
  const { t } = useLocale();
  const look = LOOK[lot.status];
  const live = isLive(lot.status);
  const frac = lot.pages > 0 ? Math.min(1, pagesInLot / lot.pages) : 0;
  return (
    <li
      ref={innerRef}
      data-key={lotKey(lot)}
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
          <p className="truncate text-sm font-medium">{t("run.lotName", { label: lot.label ?? lot.n })}</p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">{detailOf(lot)}</p>
        </div>
        <Badge variant={look.variant}>{lot.recutting ? t("run.recutBadge") : t(`run.status.${lot.status}`)}</Badge>
      </div>
      {live && <LotBar frac={frac} />}
    </li>
  );
}

/**
 * Lotes del plan como lista de actividad (panel «Salida» de la referencia 02): el lote en curso arriba, luego los terminados del
 * más reciente al más antiguo y al final los pendientes; al cambiar el orden las tarjetas se desplazan con FLIP. Scroll propio;
 * el lote en curso se mantiene a la vista.
 */
export function RunLots({ lots, pagesInLot }: { lots: RunLotView[]; pagesInLot: number }) {
  const { t } = useLocale();
  const reduced = useReducedMotion();
  const listRef = useRef<HTMLUListElement | null>(null);
  const rows = useMemo(() => activityOrder(lots), [lots]);
  useFlip(listRef, rows.map(lotKey).join(","), reduced, RUN_TIMING.flip);
  const activeRef = useRef<HTMLLIElement | null>(null);
  const active = lots.find((l) => isLive(l.status));
  const activeN = active ? lotKey(active) : undefined;
  useEffect(() => {
    // Solo desplaza la propia lista (scrollIntoView arrastraría también el cuerpo de la unión). Se mide con offsetTop, que no
    // ve la traslación del FLIP en curso: con getBoundingClientRect la tarjeta parecía estar donde venía y la lista bajaba.
    const el = activeRef.current;
    const vp = el?.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (!el || !vp) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < vp.scrollTop) vp.scrollTop = top;
    else if (bottom > vp.scrollTop + vp.clientHeight) vp.scrollTop = bottom - vp.clientHeight;
  }, [activeN]);
  if (lots.length === 0) return null;
  return (
    <ScrollArea className="min-h-0">
    <ul ref={listRef} data-slot="run-lots" aria-label={t("run.lotsAria")} className="relative flex flex-col gap-2 pr-3">
      {rows.map((l) => (
        <LotCard
          key={lotKey(l)}
          lot={l}
          pagesInLot={pagesInLot}
          innerRef={isLive(l.status) ? (el) => void (activeRef.current = el) : undefined}
        />
      ))}
    </ul>
    </ScrollArea>
  );
}
