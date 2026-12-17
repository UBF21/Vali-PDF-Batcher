import { memo, type CSSProperties } from "react";
import { useLocale } from "./i18n/useLocale";
import { formatPages } from "./format";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/Hint";
import { lotKey } from "./runActivity";
import type { RunLotView } from "./runModel";
import { RUN_TIMING } from "./runPace";

/** `wave`: retraso de la ola del cierre para esta barra (ms); sin él, la barra no ondea. */
const Bar = memo(function Bar({ lot, h, wave }: { lot: RunLotView; h: number; wave?: number }) {
  const { t } = useLocale();
  return (
    <Hint label={t("run.rail.bar", { n: lot.n, pages: formatPages(lot.pages) })}>
    <i
      data-lot={lot.n}
      data-status={lot.status}
      data-wave={wave === undefined ? undefined : ""}
      style={wave === undefined ? undefined : { animationDelay: `${wave}ms` }}
      className="run-bar relative block min-w-[2px] max-w-[var(--bar-max)] flex-1 rounded-t-[4px] bg-muted"
    >
      <b
        className={cn(
          "absolute inset-x-0 bottom-0 block origin-bottom overflow-hidden rounded-t-[4px] transition-[transform,background-color] duration-300 ease-out motion-reduce:transition-none",
          lot.status === "sealed" ? "bg-primary" : lot.status === "failed" ? "bg-destructive/70" : lot.status === "skipped" ? "bg-muted-foreground/40" : lot.status === "pending" ? "bg-primary/20" : "bg-primary/55 motion-safe:animate-live",
        )}
        style={{ height: `${h}%` }}
      />
    </i>
    </Hint>
  );
});

/** Ancho máximo de cada barra: ancho con pocos lotes (que no queden perdidas a la izquierda), fino con muchos. */
export function barMax(lots: number): number {
  return lots <= 4 ? 96 : lots <= 10 ? 64 : lots <= 20 ? 48 : 40;
}

/** Separación entre barras: 6 px como la referencia; con muchos lotes, 3 px para que quepan. */
export function barGap(lots: number): number {
  return lots <= 30 ? 6 : 3;
}

/**
 * Barra por lote del plan (altura = páginas): pendiente tenue, en curso pulsando, sellado sólido, fallido en rojo. Con `wave`
 * (cierre), las barras ondean una tras otra cada 24 ms. Alto de la referencia (56 px; 40 en ventanas bajas). Decorativa.
 */
export function RunRail({ lots, sealed, wave = false }: { lots: RunLotView[]; sealed: number; wave?: boolean }) {
  const { t } = useLocale();
  const max = Math.max(1, ...lots.map((l) => l.pages));
  const failed = lots.filter((l) => l.status === "failed").length;
  return (
    <div aria-hidden data-testid="run-rail" className="flex flex-col gap-2">
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{t("run.rail.caption")}</span>
        <span className="flex gap-2">
          <span>{t("run.rail.sealed", { sealed, total: lots.length })}</span>
          {failed > 0 && <span className="font-medium text-destructive">{t("run.rail.failed", { count: failed })}</span>}
        </span>
      </div>
      <div className="flex h-14 items-stretch justify-center short:h-10" style={{ "--bar-max": `${barMax(lots.length)}px`, gap: barGap(lots.length) } as CSSProperties}>
        {lots.map((l, i) => (
          <Bar key={lotKey(l)} lot={l} h={Math.max(8, Math.round((l.pages / max) * 100))} wave={wave ? i * RUN_TIMING.waveStagger : undefined} />
        ))}
      </div>
    </div>
  );
}
