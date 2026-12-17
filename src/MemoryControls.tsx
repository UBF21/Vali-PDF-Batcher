import { Eraser } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { useLocale } from "./i18n/useLocale";
import { forgetOrder, useMemoryOrder } from "./memoryStore";
import { Button } from "@/components/ui/button";

/** Lo que dice el estado de la memoria: cargando, dañada, de una versión futura, vacía o cuántos documentos recuerda. */
function useStatusText(): { text: string; canForget: boolean } {
  const { t } = useLocale();
  const m = useMemoryOrder();
  if (m.status === "loading") return { text: t("settings.memory.loading"), canForget: false };
  if (m.issue === "corrupt") return { text: t("settings.memory.corrupt"), canForget: true };
  if (m.issue === "future") return { text: t("settings.memory.future"), canForget: false };
  if (m.count === 0) return { text: t("settings.memory.empty"), canForget: false };
  return { text: t("settings.memory.count", { count: m.count }), canForget: true };
}

/** «Olvidar el orden manual» (spec I §3.1): el estado de lo recordado y el botón, con confirmación porque borra la memoria. */
export function MemoryControls() {
  const { t } = useLocale();
  const { text, canForget } = useStatusText();
  const [asking, setAsking] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span role="status" className="text-sm text-muted-foreground">
        {text}
      </span>
      <Button type="button" variant="outline" size="lg" disabled={!canForget} onClick={() => setAsking(true)}>
        <Eraser aria-hidden />
        {t("settings.memory.manualOrderForget")}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("settings.memory.forgetTitle")}
        description={t("settings.memory.forgetDesc")}
        keep={t("settings.memory.forgetKeep")}
        confirm={t("settings.memory.forgetConfirm")}
        onConfirm={forgetOrder}
      />
    </div>
  );
}
