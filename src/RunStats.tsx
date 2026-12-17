import NumberFlow from "@number-flow/react";
import { Clock, Files, Layers, List } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useLocale } from "./i18n/useLocale";
import { cn } from "@/lib/utils";
import { clock, etaSeconds, type RunModel } from "./runModel";

interface Props {
  model: RunModel;
  docsDone: number;
  pagesDone: number;
  elapsed: number;
  pct01: number;
}

function Met({ icon: Icon, label, children, note, extra }: { icon: ComponentType<{ className?: string }>; label: string; children: ReactNode; note: ReactNode; extra?: string | null }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-3 rounded-xl border bg-background/60 p-2.5")}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-brand">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <small className="block truncate text-xs leading-tight text-muted-foreground">{label}</small>
        <strong className="flex items-baseline gap-1 text-lg leading-tight font-semibold tabular-nums">
          {children}
          <span className="truncate text-xs font-normal text-muted-foreground">{note}</span>
        </strong>
        {extra && (
          <small data-vr-mask="" className="block truncate text-xs leading-tight text-muted-foreground tabular-nums">
            {extra}
          </small>
        )}
      </div>
    </div>
  );
}

/** Estadísticas en vivo: lotes listos, documentos, páginas (números animados) y tiempo transcurrido / restante. */
export function RunStats({ model, docsDone, pagesDone, elapsed, pct01 }: Props) {
  const { t, locale } = useLocale();
  const eta = etaSeconds(elapsed, pct01);
  return (
    <div aria-label={t("run.stats.aria")} role="group" className="grid w-full grid-cols-2 gap-2">
      <Met icon={Layers} label={t("run.stats.sealed")} note={`/ ${model.lots.length}`}>
        <NumberFlow value={model.sealed} locales={locale} />
      </Met>
      <Met icon={Files} label={t("run.stats.docs")} note={`/ ${model.totalDocs}`}>
        <NumberFlow value={docsDone} locales={locale} />
      </Met>
      <Met icon={List} label={t("run.stats.pages")} note={`/ ${model.totalPages}`}>
        <NumberFlow value={pagesDone} locales={locale} />
      </Met>
      <Met icon={Clock} label={t("run.stats.elapsed")} note="" extra={eta === null ? null : t("run.stats.eta", { time: clock(eta) })}>
        <span data-testid="run-elapsed" data-vr-mask="">
          {clock(elapsed)}
        </span>
      </Met>
    </div>
  );
}
