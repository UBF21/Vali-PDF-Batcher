import type { ReactNode } from "react";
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

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  /** Texto del botón que no hace nada («Conservar»). */
  keep: string;
  /** Texto del botón que ejecuta la acción. */
  confirm: string;
  onConfirm: () => void;
  /** Acción destructiva (rojo) o neutra. */
  destructive?: boolean;
}

/** Confirmación modal accesible (foco atrapado, Esc cancela) para acciones que borran o cambian varias cosas a la vez. */
export function ConfirmDialog({ open, onOpenChange, title, description, keep, confirm, onConfirm, destructive = true }: Props) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{keep}</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
