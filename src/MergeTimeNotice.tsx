import { Hourglass } from "lucide-react";
import { useTranslation } from "react-i18next";
import { timeNotice } from "./mergeTime";
import { clock } from "./runModel";
import type { DocInfo, Plan } from "./types";

/**
 * Aviso previo a unir (junto a «solo lectura», «en la nube» y las pérdidas de firma/XFA/capas) cuando el trabajo es grande: algún
 * documento enorme (spec §13) o una unión estimada de un minuto o más. El tiempo lo estima el motor y se escribe como el reloj de la
 * escena de proceso (mm:ss).
 */
export function MergeTimeNotice({ plan, docs }: { plan: Plan; docs: readonly (DocInfo | undefined)[] }) {
  const { t } = useTranslation();
  const notice = timeNotice(plan, docs);
  if (!notice) return null;
  const time = clock(Math.max(1, notice.seconds));
  return (
    <p role="status" data-testid="time-notice" className="flex items-start gap-2 text-sm text-muted-foreground">
      <Hourglass className="mt-0.5 size-4 shrink-0" aria-hidden />
      {notice.huge > 0 ? t("batch.timeHuge", { count: notice.huge, time }) : t("batch.timeLong", { time })}
    </p>
  );
}
