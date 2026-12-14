import { createContext, useContext } from "react";
import { FileMinus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DocInfo } from "./types";

/** Páginas en blanco detectadas y que NO se omiten, por ruta del documento (las omitidas viajan en el propio `DocInfo.omitPages`). */
export const BlankDetectedContext = createContext<Record<string, number>>({});

/**
 * Insignia de un documento con páginas en blanco: «3 omitidas» si se dejan fuera de la unión, o «3 en blanco» si solo se detectaron.
 * Una pieza del modo dividir solo habla de las omitidas de su tramo.
 */
export function BlankBadge({ doc }: { doc: DocInfo }) {
  const { t } = useTranslation();
  const detected = useContext(BlankDetectedContext)[doc.path] ?? 0;
  const omitted = doc.omitPages?.length ?? 0;
  if (omitted === 0 && (detected === 0 || doc.piece)) return null;
  const text = omitted > 0 ? t("blank.badgeOmitted", { count: omitted }) : t("blank.badge", { count: detected });
  return (
    <span data-blank-badge={omitted > 0 ? "omitted" : "detected"} className="flex items-center gap-1 text-xs text-muted-foreground" title={t("rules.blank.label")}>
      <FileMinus className="size-3.5" aria-hidden />
      {text}
    </span>
  );
}
