import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { BlankSheet } from "./BlankSheet";
import type { BlankPages } from "./hooks/useBlankPages";
import type { BlankAction, DocInfo } from "./types";

interface Props {
  blank: BlankPages;
  action: BlankAction;
  noReview: boolean;
  /** Documentos de la lista (para la hoja de revisión). */
  docs: DocInfo[];
  passwordFor: (path: string) => string | undefined;
}

const total = (m: Record<string, number[]>): number => Object.values(m).reduce((n, p) => n + p.length, 0);

/** Texto de estado: cuántas se omiten, o cuántas se detectaron si solo se marcan o falta revisarlas. */
function statusLine(t: TFunction, blank: BlankPages, action: BlankAction): string | null {
  if (blank.detectedCount === 0) return null;
  if (action === "mark") return t("blank.markNotice", { count: blank.detectedCount });
  const omitting = total(blank.omitted);
  return omitting > 0 ? t("blank.willOmit", { count: omitting }) : t("blank.reviewHint");
}

function SearchProgress({ progress }: { progress: NonNullable<BlankPages["progress"]> }) {
  const { t } = useTranslation();
  const label = t("blank.searching", { done: progress.done, total: progress.total });
  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div role="status" className="grid gap-1">
      <span>{label}</span>
      <Progress value={percent} aria-label={label} />
    </div>
  );
}

function Line({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className="flex min-w-0 flex-1 items-start gap-2">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        {text}
      </p>
      {children}
    </div>
  );
}

/**
 * Avisos de páginas en blanco sobre la lista: progreso de la búsqueda, cuántas se omiten o solo se marcan, documentos que no se pudieron
 * revisar y el botón que abre la hoja de revisión. Sin la función activada no pinta nada.
 */
export function BlankNotices({ blank, action, noReview, docs, passwordFor }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (action === "none") return null;
  const line = statusLine(t, blank, action);
  const canReview = action === "omit" && !noReview && blank.detectedCount > 0;
  return (
    <div data-testid="blank-notices" className="grid gap-2 text-sm text-muted-foreground">
      {blank.searching && blank.progress && <SearchProgress progress={blank.progress} />}
      {line && (
        <Line text={line}>
          {canReview && (
            <Button type="button" variant="outline" data-blank-review onClick={() => setOpen(true)}>
              {t("rules.blank.review", { count: blank.detectedCount })}
            </Button>
          )}
        </Line>
      )}
      {blank.failed > 0 && <Line text={t("blank.failed", { count: blank.failed })} />}
      <BlankSheet open={open} onOpenChange={setOpen} docs={docs} detected={blank.detected} confirmed={blank.confirmed} passwordFor={passwordFor} onApply={blank.confirm} />
    </div>
  );
}
