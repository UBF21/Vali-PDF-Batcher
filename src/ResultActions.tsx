import { CircleAlert, FileText, FolderOpen, RefreshCcw, RotateCcw } from "lucide-react";
import { useLocale } from "./i18n/useLocale";
import { Button } from "@/components/ui/button";

interface Props {
  actionError: string | null;
  hasResults: boolean;
  canRetry: boolean;
  retryLabel?: string;
  onNew: () => void;
  onRetry?: () => void;
  /** «Reintentar N lotes fallidos» (P4): re-ejecuta solo esos lotes sin volver a la revisión. */
  failedRetry?: { count: number; onClick: () => void; disabled: boolean };
  onReport: () => void;
  onOpenFolder: () => void;
}

/** Barra de acciones: «Nuevo lote» es la primaria; el resto, secundarias con icono. */
export function ResultActions({ actionError, hasResults, canRetry, retryLabel, onNew, onRetry, failedRetry, onReport, onOpenFolder }: Props) {
  const { t } = useLocale();
  return (
    <footer className="flex flex-wrap items-center gap-2 px-6 py-4 max-[900px]:px-4">
      <p aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted-foreground empty:hidden">
        {actionError && (
          <>
            <CircleAlert className="size-4 shrink-0" aria-hidden />
            {actionError}
          </>
        )}
      </p>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2 max-[900px]:w-full">
        {failedRetry && (
          <Button type="button" variant="outline" size="lg" disabled={failedRetry.disabled} onClick={failedRetry.onClick}>
            <RefreshCcw aria-hidden />{t("result.retryFailed", { count: failedRetry.count })}
          </Button>
        )}
        {canRetry && (
          <Button type="button" variant="outline" size="lg" onClick={onRetry}>
            <RotateCcw aria-hidden />{retryLabel ?? t("result.retry.pending")}
          </Button>
        )}
        {hasResults && (
          <Button type="button" variant="outline" size="lg" onClick={onReport}>
            <FileText aria-hidden />{t("result.act.report")}
          </Button>
        )}
        <Button type="button" variant="outline" size="lg" onClick={onOpenFolder}>
          <FolderOpen aria-hidden />{t("result.act.openFolder")}
        </Button>
        <Button type="button" size="lg" className="px-6 font-semibold" onClick={onNew}>{t("result.act.new")}</Button>
      </div>
    </footer>
  );
}
