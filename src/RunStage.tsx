import NumberFlow from "@number-flow/react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPages } from "./format";
import type { RunLotView, RunModel } from "./runModel";
import "./run-motion.css";

const CIRC = 251.3;
const MAX_SHEETS = 6;

/** Una hoja del montón: cada PDF que entra al lote cae sobre las anteriores. */
function Sheet({ i, fresh }: { i: number; fresh: boolean }) {
  return (
    <span
      data-testid="run-sheet"
      className={cn("absolute h-[72px] w-14 overflow-hidden rounded-md border bg-card shadow-xs", fresh && "run-sheet-in")}
      style={{ left: i % 2 ? 22 : 14, bottom: 6 + i * 6, zIndex: i + 1 }}
    >
      <span className="absolute inset-x-2 top-2.5 h-1 w-1/2 rounded-sm bg-foreground/30" />
      <span className="absolute inset-x-2 top-6 bottom-3 rounded-sm bg-[repeating-linear-gradient(to_bottom,var(--border)_0_3px,transparent_3px_8px)]" />
    </span>
  );
}

/** Cuadernillo del lote ya sellado: lomo, cinta de atado y marca de comprobado. */
function Booklet({ lot }: { lot: RunLotView }) {
  return (
    <span
      data-testid="run-booklet"
      className="run-sheet-in absolute bottom-2 left-3 grid h-24 w-[72px] place-content-center rounded-l-sm rounded-r-xl bg-primary text-center text-primary-foreground shadow-md"
    >
      <span className="absolute inset-y-0 left-0 w-2.5 rounded-l-sm bg-black/25" />
      <span className="run-band-in absolute inset-x-0 top-[44%] h-2.5 bg-success/90" />
      <b className="relative pl-2 text-lg leading-tight">L{lot.n}</b>
      <small className="relative pl-2 text-[11px] opacity-90">{formatPages(lot.pages)}</small>
      <Check className="absolute top-1 right-1 size-3.5" aria-hidden />
    </span>
  );
}

/** Anillo con las páginas del lote en curso. */
function PageRing({ done, total, sealing }: { done: number; total: number; sealing: boolean }) {
  const frac = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="relative size-[104px] shrink-0">
      <svg viewBox="0 0 104 104" className="size-full -rotate-90">
        <circle cx="52" cy="52" r="40" fill="none" strokeWidth="8" className="stroke-muted" />
        <circle
          cx="52"
          cy="52"
          r="40"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={CIRC}
          strokeDashoffset={CIRC * (1 - frac)}
          className={cn(
            "transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none",
            sealing ? "stroke-success" : "stroke-primary",
          )}
        />
      </svg>
      <span className="absolute inset-0 grid place-content-center text-center">
        <NumberFlow value={done} className="text-2xl leading-none font-semibold tabular-nums" />
        <small className="text-xs text-muted-foreground">/ {total} págs</small>
      </span>
    </div>
  );
}

function caption(model: RunModel): string {
  const { current, docsInLot, sealing } = model;
  if (sealing) return "Lote sellado";
  if (!current) return "Leyendo el plan";
  return `${docsInLot} de ${current.docs} ${current.docs === 1 ? "documento" : "documentos"}`;
}

/** Escena viva del lote en curso: anillo de páginas, PDFs entrando al lote y cuadernillo sellado. Decorativa (aria-hidden). */
export function RunStage({ model, paused }: { model: RunModel; paused: boolean }) {
  const { current, docsInLot, pagesInLot, sealing } = model;
  const shown = Math.min(docsInLot, MAX_SHEETS);
  return (
    <div
      aria-hidden
      data-testid="run-stage"
      data-paused={paused || undefined}
      className="flex flex-col items-center gap-3 rounded-xl border bg-muted/30 px-4 py-5"
    >
      <p className="text-sm font-medium">{current ? `Lote ${current.n}` : "Esperando el primer lote"}</p>
      <div className="flex items-center gap-6">
        <PageRing done={pagesInLot} total={current?.pages ?? 0} sealing={sealing} />
        <div className="relative h-28 w-24 shrink-0" data-testid="run-stack">
          {!sealing &&
            Array.from({ length: shown }, (_, i) => <Sheet key={`${current?.n}-${i}`} i={i} fresh={i === docsInLot - 1} />)}
          {sealing && current && <Booklet lot={current} />}
        </div>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">{caption(model)}</p>
    </div>
  );
}
