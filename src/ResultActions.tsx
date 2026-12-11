import { CircleAlert, FileText, FolderOpen, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  actionError: string | null;
  hasResults: boolean;
  canRetry: boolean;
  retryLabel?: string;
  onNew: () => void;
  onRetry?: () => void;
  onReport: () => void;
  onOpenFolder: () => void;
}

/** Barra de acciones: «Nuevo lote» es la primaria; el resto, secundarias con icono. */
export function ResultActions({ actionError, hasResults, canRetry, retryLabel = "Reintentar pendientes", onNew, onRetry, onReport, onOpenFolder }: Props) {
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
        {canRetry && (
          <Button type="button" variant="outline" size="lg" onClick={onRetry}>
            <RotateCcw aria-hidden />{retryLabel}
          </Button>
        )}
        {hasResults && (
          <Button type="button" variant="outline" size="lg" onClick={onReport}>
            <FileText aria-hidden />Reporte
          </Button>
        )}
        <Button type="button" variant="outline" size="lg" onClick={onOpenFolder}>
          <FolderOpen aria-hidden />Abrir carpeta
        </Button>
        <Button type="button" size="lg" className="px-6 font-semibold" onClick={onNew}>Nuevo lote</Button>
      </div>
    </footer>
  );
}
