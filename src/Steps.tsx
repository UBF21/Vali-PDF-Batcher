import { Check, FileText, ListChecks, LoaderCircle, Merge, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Phase } from "./hooks";
import { cn } from "@/lib/utils";

type StepState = "done" | "current" | "todo";

const STEPS = [
  { label: "batch.steps.files", icon: FileText },
  { label: "batch.steps.review", icon: ListChecks },
  { label: "batch.steps.merge", icon: Merge },
] as const satisfies readonly { label: string; icon: LucideIcon }[];

function currentIndex(phase: Phase, hasRows: boolean): number {
  if (phase === "finished") return 3;
  if (phase === "running") return 2;
  return hasRows ? 1 : 0;
}

function stateOf(index: number, current: number): StepState {
  if (index < current) return "done";
  return index === current ? "current" : "todo";
}

const BADGE: Record<StepState, string> = {
  done: "bg-primary text-primary-foreground",
  current: "bg-primary text-primary-foreground shadow-[0_0_0_4px_color-mix(in_oklab,var(--primary)_18%,transparent)]",
  todo: "bg-muted text-faint",
};

function Badge({ state, icon: Icon, running }: { state: StepState; icon: LucideIcon; running: boolean }) {
  return (
    <span className={cn("relative grid size-8 shrink-0 place-items-center rounded-full", BADGE[state])}>
      {state === "done" ? (
        <Check key="done" className="size-4 animate-pop" strokeWidth={2.5} />
      ) : running && state === "current" ? (
        <LoaderCircle className="size-4 animate-spin" />
      ) : (
        <Icon className="size-4" />
      )}
    </span>
  );
}

/** Conector entre pasos: se llena (transform) cuando el paso anterior queda completo. */
function Connector({ filled }: { filled: boolean }) {
  return (
    <span aria-hidden className="relative h-0.5 w-10 overflow-hidden rounded-full bg-border max-[1100px]:w-5">
      <span
        className={cn(
          "absolute inset-0 origin-left bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none",
          filled ? "scale-x-100" : "scale-x-0",
        )}
      />
    </span>
  );
}

/** Indica en qué punto del flujo está la persona: elegir, revisar o unir. */
export function Steps({ phase, hasRows }: { phase: Phase; hasRows: boolean }) {
  const { t } = useTranslation();
  const current = currentIndex(phase, hasRows);
  return (
    <ol className="flex items-center gap-2 rounded-full border bg-card p-1.5 pr-4 shadow-xs" aria-label={t("batch.steps.aria")}>
      {STEPS.map(({ label, icon }, i) => {
        const state = stateOf(i, current);
        return (
          <li key={label} aria-current={state === "current" ? "step" : undefined} className="flex items-center gap-2">
            {i > 0 && <Connector filled={i <= current} />}
            <Badge state={state} icon={icon} running={phase === "running"} />
            <span
              className={cn(
                "text-sm font-medium",
                state === "current" ? "text-foreground" : state === "done" ? "text-muted-foreground" : "text-faint",
                state !== "current" && "max-[1100px]:hidden",
              )}
            >
              {t(label)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
