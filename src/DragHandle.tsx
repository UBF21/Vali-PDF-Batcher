import { GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/Hint";
import { cn } from "@/lib/utils";
import type { RowDragApi } from "./useRowDrag";

/**
 * Asa para reordenar una fila (orden manual): se arrastra con el puntero (40 px, objetivo táctil) o, con el foco, Espacio la levanta,
 * las flechas la mueven y Espacio o Intro la sueltan. `touch-none` evita que el dedo desplace la lista en vez de arrastrar la fila.
 */
export function DragHandle({ path, name, drag, lifted, className }: { path: string; name: string; drag: RowDragApi; lifted: boolean; className?: string }) {
  const { t } = useTranslation();
  const label = t("row.dragHandle", { name });
  return (
    <Hint label={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        data-drag-handle
        aria-label={label}
        aria-roledescription={t("row.dragRole")}
        aria-pressed={lifted}
        className={cn("cursor-grab touch-none text-muted-foreground select-none hover:text-foreground active:cursor-grabbing", className)}
        onPointerDown={(e) => drag.onPointerDown(e, path)}
        onKeyDown={(e) => drag.onKeyDown(e, path)}
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </Button>
    </Hint>
  );
}
