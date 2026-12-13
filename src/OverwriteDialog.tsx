import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { ConflictFile } from "./types";

/** Cuántos nombres se listan; el resto se resume en «y N más». */
export const OVERWRITE_LIST_MAX = 8;

interface Props {
  /** Los archivos que se sobrescribirían; `null` = el diálogo está cerrado. */
  files: ConflictFile[] | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirmación explícita de «Sobrescribir» (spec §5.4): lista lo que se va a reemplazar y avisa de que no se puede deshacer.
 * El foco empieza en «Cancelar» (el botón seguro): confirmar exige un gesto deliberado, y Esc o cerrar cancelan.
 */
export function OverwriteDialog({ files, onCancel, onConfirm }: Props) {
  const { t } = useTranslation();
  const list = files ?? [];
  const shown = list.slice(0, OVERWRITE_LIST_MAX);
  const rest = list.length - shown.length;
  return (
    <AlertDialog open={files !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="overwrite-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("overwrite.title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("overwrite.body", { count: list.length })}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul aria-label={t("overwrite.listAria")} className="max-h-48 space-y-1 overflow-y-auto rounded-lg border bg-muted/40 p-3 text-sm">
          {shown.map((f) => (
            <li key={f.path} className="truncate font-medium" title={f.path}>
              {f.name}
            </li>
          ))}
          {rest > 0 && <li className="text-muted-foreground">{t("overwrite.more", { count: rest })}</li>}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {t("overwrite.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
