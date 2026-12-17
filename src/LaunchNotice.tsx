import { Inbox, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

interface Props {
  /** PDFs recibidos de otra aplicación que esperan (0 = no se muestra nada). */
  count: number;
  /** Con una unión en curso todavía no se pueden añadir: se explica en vez de ofrecer el botón. */
  running: boolean;
  onAdd: () => void;
  onDismiss: () => void;
}

/** Aviso de los PDFs recibidos de otra aplicación mientras había una unión en curso o un resultado a la vista (spec E §3.3). */
export function LaunchNotice({ count, running, onAdd, onDismiss }: Props) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <div role="status" data-testid="launch-notice" className="mx-6 mt-4 flex items-center gap-3 rounded-lg border bg-muted px-4 py-2 text-sm max-[900px]:mx-5">
      <Inbox className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words">
        {t("launch.queued", { count })} {running && <span className="text-muted-foreground">{t("launch.queuedWait")}</span>}
      </span>
      {!running && (
        <Button size="sm" onClick={onAdd}>
          <Plus aria-hidden />
          {t("launch.queuedAdd")}
        </Button>
      )}
      <Button variant="ghost" size="icon" aria-label={t("launch.queuedDismiss")} onClick={onDismiss}>
        <X aria-hidden />
      </Button>
    </div>
  );
}
