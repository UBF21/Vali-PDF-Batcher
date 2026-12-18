// Franja de resultado: aparece solo al terminar la reproducción. «Resultado: N archivos» y una insignia por lote con lo que lleva.
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { LabUnit } from "./events";

export interface ResultProps {
  /** Se ha llegado al último paso. */
  done: boolean;
  /** Lo que lleva cada lote al final (`finalLots`), en orden. */
  lots: number[];
  unit: LabUnit;
}

export function LabResult({ done, lots, unit }: ResultProps) {
  const { t } = useTranslation();
  if (!done) return null;
  const unitText = (v: number) => t(unit === "pages" ? "examples.unit.pages" : "examples.unit.mb", { count: v });
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/35 bg-success/10 px-4 py-3">
      <Check className="size-[18px] flex-none text-success" strokeWidth={2.4} aria-hidden="true" />
      <span className="font-semibold text-success">{t("examples.result", { count: lots.length })}</span>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {lots.map((acc, i) => (
          <li key={i}>
            <Badge variant="outline" className="h-auto bg-card px-2.5 py-1 text-[12.5px] font-semibold tabular-nums">
              {t("examples.lotBadge", { n: i + 1, v: acc, u: unitText(acc) })}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}
