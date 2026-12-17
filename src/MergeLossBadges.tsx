import { Layers, PenLine, ShieldAlert, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TextTip } from "@/components/Hint";
import { countLosses, lossesOf, lossSummary, type LossKind } from "./mergeLoss";
import type { DocInfo } from "./types";

/** Icono, texto corto y explicación de cada caso (la explicación dice qué pasará al unir, según lo medido con qpdf). */
const BADGE: Record<LossKind, { icon: LucideIcon; label: string; tip: string }> = {
  signed: { icon: PenLine, label: "row.signed", tip: "row.signedTip" },
  xfa: { icon: ShieldAlert, label: "row.xfa", tip: "row.xfaTip" },
  layers: { icon: Layers, label: "row.layers", tip: "row.layersTip" },
};

/**
 * Insignias de lo que la unión no conserva de este documento (firma digital, XFA, capas; spec §17 R2). Icono y texto, nunca solo color;
 * la explicación va en el tooltip y en el nombre accesible, y cada insignia se puede enfocar con el teclado para leerla.
 */
export function MergeLossBadges({ doc }: { doc: DocInfo }) {
  const { t } = useTranslation();
  return lossesOf(doc).map((kind) => {
    const { icon: Icon, label, tip } = BADGE[kind];
    const text = t(tip as never) as string;
    return (
      <TextTip key={kind} data-loss={kind} role="img" aria-label={`${t(label as never) as string}: ${text}`} tip={text} focusable className="flex items-center gap-1 text-xs text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {t(label as never) as string}
      </TextTip>
    );
  });
}

/** Aviso agregado previo a unir (junto a «solo lectura» o «en la nube»): cuántos documentos del plan pierden algo al unir y qué. */
export function MergeLossNotice({ docs }: { docs: readonly (DocInfo | undefined)[] }) {
  useTranslation(); // repinta al cambiar de idioma
  const counts = countLosses(docs);
  if (counts.total === 0) return null;
  return (
    <p role="status" data-testid="loss-notice" className="flex items-start gap-2 text-sm text-muted-foreground">
      <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {lossSummary(counts)}
    </p>
  );
}
