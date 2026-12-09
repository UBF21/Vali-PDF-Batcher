import NumberFlow from "@number-flow/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatPages } from "./format";
import { clampPct } from "./report";
import type { Plan, Progress } from "./types";

const CANCEL_GRACE_MS = 20_000;

export function RunPanel({
  progress,
  plan,
  onCancel,
  onPause,
}: {
  progress: Progress | null;
  plan: Plan | null;
  onCancel: () => Promise<boolean> | void;
  onPause?: (paused: boolean) => Promise<boolean> | void;
}) {
  const pct = Math.round(clampPct(progress?.pct ?? 0) * 100);
  const [cancelling, setCancelling] = useState(false);
  const [stalled, setStalled] = useState(false);
  // La pausa se aplica entre lotes; el panel se recrea en cada unión, así que arranca sin pausa.
  const [paused, setPaused] = useState(false);
  const [pausing, setPausing] = useState(false);
  useEffect(() => {
    if (progress === null) setCancelling(false);
  }, [progress]);
  // Si tras cancelar no llega el resultado final, se vuelve a ofrecer el botón en vez de quedar en espera.
  useEffect(() => {
    if (!cancelling) return;
    const t = setTimeout(() => {
      setCancelling(false);
      setStalled(true);
    }, CANCEL_GRACE_MS);
    return () => clearTimeout(t);
  }, [cancelling]);
  const total = plan?.stats.lots ?? 0;
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-6 shadow-xs">
      <header className="flex items-start justify-between gap-6">
        <div>
          <h2 className="text-base font-semibold">Uniendo los lotes</h2>
          <p id="run-lot-line" role="status" aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            {progress ? `Lote ${progress.lot} de ${progress.lotsTotal}` : "Preparando…"}
            {paused && " · En pausa"}
          </p>
        </div>
        <NumberFlow value={pct} suffix="%" className="text-5xl font-semibold tabular-nums" aria-label="Progreso total" />
      </header>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-labelledby="run-lot-line" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div
          className="h-full origin-left bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <div className="flex h-14 items-end gap-1" aria-hidden>
        {plan?.lots.map((l) => (
          <div
            key={l.n}
            className={`h-full flex-1 rounded-t-sm ${progress && l.n <= progress.lotsSealed ? "bg-primary" : "bg-muted"}`}
          />
        ))}
      </div>
      <dl className="grid grid-cols-3 gap-4 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">PDFs unidos</dt>
          <dd className="font-semibold tabular-nums"><NumberFlow value={progress?.pdfsDone ?? 0} /></dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Páginas</dt>
          <dd className="font-semibold tabular-nums">{formatPages(progress?.pagesDone ?? 0)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Lotes sellados</dt>
          <dd className="font-semibold tabular-nums"><NumberFlow value={progress?.lotsSealed ?? 0} /> / {total}</dd>
        </div>
      </dl>
      <footer className="flex items-center justify-between gap-4 border-t pt-4">
        <p className="text-sm text-muted-foreground">Cancelar conserva los lotes ya sellados. Tus PDFs originales no se tocan.</p>
        {stalled && (
          <p role="alert" className="text-sm font-medium">
            La cancelación tarda más de lo normal. Puedes volver a intentarlo.
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={cancelling || pausing}
          onClick={async () => {
            const next = !paused;
            setPausing(true);
            // Si el backend rechaza la pausa, el estado no cambia.
            if ((await onPause?.(next)) !== false) setPaused(next);
            setPausing(false);
          }}
        >
          {paused ? "Reanudar" : "Pausar"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={cancelling}
          onClick={async () => {
            setStalled(false);
            setCancelling(true);
            // Si el backend rechaza la cancelación, el botón se vuelve a ofrecer.
            if ((await onCancel()) === false) setCancelling(false);
          }}
        >
          {cancelling ? "Cancelando…" : "Cancelar"}
        </Button>
      </footer>
    </section>
  );
}
