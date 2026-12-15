import { useTranslation } from "react-i18next";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TextTip } from "@/components/Hint";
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
        <ScrollArea className="rounded-lg border bg-muted/40 *:data-[slot=scroll-area-viewport]:max-h-48">
          <ul aria-label={t("overwrite.listAria")} className="space-y-1 p-3 text-sm">
            {shown.map((f) => (
              <TextTip as="li" key={f.path} className="truncate font-medium" tip={f.path}>
                {f.name}
              </TextTip>
            ))}
            {rest > 0 && <li className="text-muted-foreground">{t("overwrite.more", { count: rest })}</li>}
          </ul>
        </ScrollArea>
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
