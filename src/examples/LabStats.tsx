// Resumen del laboratorio: 4 tarjetas (Lotes, Total, Relleno y «Mejora» en Adelantar / «Último lote» en las demás) con NumberFlow.
// Dos columnas en ancho estrecho. Presentacional: recibe el `Summary` de `summarize`.
import NumberFlow from "@number-flow/react";
import { ArrowRight } from "lucide-react";
import { useLocale } from "@/i18n/useLocale";
import type { LabUnit, Summary } from "./events";

export interface StatsProps {
  summary: Summary;
  unit: LabUnit;
  /** Documentos del plan (ya partidos, si se parten). */
  docCount: number;
  /** Pestaña «Adelantar»: la cuarta tarjeta es «Mejora» en vez de «Último lote». */
  lookahead: boolean;
  /** Interruptor «Adelantar» encendido (apagado, la tarjeta dice «Adelantar apagado»). */
  lookOn: boolean;
}

interface CardProps {
  label: string;
  hint: string;
  children: React.ReactNode;
}

function Card({ label, hint, children }: CardProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-surface-2 p-4">
      <span className="text-[11px] font-semibold tracking-[.08em] text-muted-foreground uppercase">{label}</span>
      <strong className="flex flex-wrap items-baseline gap-x-1.5 text-[22px] font-semibold tracking-tight tabular-nums">{children}</strong>
      <span className="text-xs text-pretty text-muted-foreground">{hint}</span>
    </div>
  );
}

const Unit = ({ children }: { children: React.ReactNode }) => <span className="text-sm font-medium text-muted-foreground">{children}</span>;

export function LabStats({ summary, unit, docCount, lookahead, lookOn }: StatsProps) {
  const { t, locale } = useLocale();
  const fmt = unit === "mb" ? { maximumFractionDigits: 1 } : undefined;
  const unitText = (v: number) => t(unit === "pages" ? "examples.unit.pages" : "examples.unit.mb", { count: v });
  const pct = (v: number) => <NumberFlow value={Math.round(v * 100)} locales={locale} suffix=" %" />;
  const num = (v: number) => <NumberFlow value={v} locales={locale} format={fmt} />;
  const gain = summary.improvement ?? { from: summary.fill, to: summary.fill };
  return (
    <div className="grid grid-cols-4 gap-3 max-[900px]:grid-cols-2">
      <Card label={t("examples.stats.lots")} hint={t("examples.stats.lotsHint", { count: summary.lots })}>
        <NumberFlow value={summary.lots} locales={locale} />
      </Card>
      <Card label={t("examples.stats.total")} hint={t("examples.stats.totalHint", { count: docCount })}>
        {num(summary.total)} <Unit>{unitText(summary.total)}</Unit>
      </Card>
      <Card label={t("examples.stats.fill")} hint={t("examples.stats.fillHint")}>{pct(summary.fill)}</Card>
      {lookahead ? (
        <Card label={t("examples.stats.gain")} hint={lookOn ? t("examples.stats.gainHint") : t("examples.stats.gainOff")}>
          {pct(gain.from)} <ArrowRight className="size-4 self-center text-muted-foreground" aria-hidden="true" /> {pct(gain.to)}
        </Card>
      ) : (
        <Card label={t("examples.stats.last")} hint={t("examples.stats.lastHint")}>
          {num(summary.lastLot)} <Unit>{unitText(summary.lastLot)}</Unit>
        </Card>
      )}
    </div>
  );
}
