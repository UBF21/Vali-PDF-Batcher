import NumberFlow from "@number-flow/react";
import { Check, FolderOpen, Loader } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useLocale } from "./i18n/useLocale";
import { RUN_TIMING } from "./runPace";
import { countSteps, type SaveStep, type SaveStepState } from "./runSaveSteps";

/** Círculo de 20 px de cada verificación (`.ck .o` de la referencia): vacío, girando mientras el motor la hace, o comprobado. */
function StepMark({ state }: { state: SaveStepState }) {
  if (state === "done") {
    return (
      <span className="run-popi grid size-5 shrink-0 place-items-center rounded-full bg-success text-background">
        <Check className="size-3" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  return (
    <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border", state === "active" ? "border-primary text-brand" : "border-border")}>
      {state === "active" && <Loader className="size-3 motion-safe:animate-spin" aria-hidden />}
    </span>
  );
}

/**
 * Fase «Guardar» (§11.2 punto 6): carpeta y lista de verificaciones (lotes con sus marcadores, originales y reporte) que se
 * marcan cuando el motor las anuncia. Es texto accesible: cada fila dice además su estado («hecho», «en curso», «pendiente»);
 * no es región viva (lo anuncia la línea de estado de la cabecera, una vez por fase).
 */
export function RunSaveList({ steps }: { steps: SaveStep[] }) {
  const { t } = useLocale();
  return (
    <div data-testid="run-save" className="m-auto flex flex-col items-center gap-4 p-4">
      <span aria-hidden className="grid size-14 place-items-center rounded-[16px] bg-primary/10 text-brand">
        <FolderOpen className="size-7" />
      </span>
      <ul aria-label={t("run.save.title")} className="flex flex-col items-start gap-2 text-sm">
        {steps.map((s) => (
          <li key={s.key} data-step={s.key} data-state={s.state} className={cn("flex items-center gap-2 transition-colors duration-200", s.state === "pending" ? "text-muted-foreground" : "text-foreground")}>
            <StepMark state={s.state} />
            <span>{s.label}</span>
            <span className="sr-only">{` · ${t(`run.save.state.${s.state}`)}`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Cuenta hasta `n` en los pasos de la referencia (70 ms cada uno): cinco cambios en total, nunca uno por fotograma. */
function useCountUp(n: number, reduced: boolean): number {
  const steps = countSteps(n);
  const [value, setValue] = useState(reduced ? n : 0);
  useEffect(() => {
    if (reduced) {
      setValue(n);
      return;
    }
    const timers = steps.map((v, i) => setTimeout(() => setValue(v), (i + 1) * RUN_TIMING.bigStep));
    return () => timers.forEach(clearTimeout);
    // `steps` sale de `n`: basta con `n`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, reduced]);
  return value;
}

/**
 * Cierre (§11.2 punto 7): insignia con anillos, número grande de lotes con contador y su leyenda. La ola de barras la hace la
 * franja de lotes y el porcentaje en verde la cabecera. Con movimiento reducido, el mismo contenido sin animar.
 */
export function RunDone({ lots, reduced }: { lots: number; reduced: boolean }) {
  const { t, locale } = useLocale();
  const value = useCountUp(lots, reduced);
  return (
    <div data-testid="run-done" data-lots={lots} className="m-auto flex flex-col items-center gap-2 p-4 text-center">
      <span aria-hidden data-testid="run-burst" className="run-burst relative mb-2 grid size-[72px] place-items-center rounded-full bg-success text-background">
        <Check className="size-7" strokeWidth={2.5} />
      </span>
      <span data-testid="run-big-lots" data-value={value} className="text-5xl leading-none font-semibold tracking-tight tabular-nums">
        <NumberFlow value={value} locales={locale} />
      </span>
      <p className="text-sm text-muted-foreground">{t("run.done.lots", { count: lots })}</p>
    </div>
  );
}
