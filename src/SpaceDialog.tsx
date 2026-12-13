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
import { formatBytes } from "./format";
import type { SpaceCheck } from "./types";

interface Props {
  /** Lo que falta en el disco; `null` = el diálogo está cerrado. */
  check: SpaceCheck | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Aviso de que la unión no cabe en el disco. Dice cuánto hace falta y cuánto queda; ofrece «Unir de todos modos» (los lotes que
 * quepan se sellan y el motor se detiene limpiamente en el primero que no) salvo que el faltante sea crítico (< 5 % de lo necesario).
 * El foco empieza en «Cancelar», el botón seguro.
 */
export function SpaceDialog({ check, onCancel, onConfirm }: Props) {
  const { t } = useTranslation();
  const needed = formatBytes(check?.needed ?? 0);
  const free = formatBytes(check?.free ?? 0);
  return (
    <AlertDialog open={check !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="space-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("space.title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {check?.volume ? t("space.body", { needed, free, volume: check.volume }) : t("space.bodyNoVolume", { needed, free })} {t(check?.critical ? "space.critical" : "space.advice")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>{t("common.cancel")}</AlertDialogCancel>
          {!check?.critical && (
            <AlertDialogAction variant="destructive" onClick={onConfirm}>
              {t("space.continue")}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
