import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { StoreIssue } from "./versioned";


/** Aviso no bloqueante sobre el estado de un almacén de datos (dañado, reparado o de una versión futura). */
export function StoreNotice({ what, issue }: { what: "profiles" | "history"; issue: StoreIssue }) {
  const { t } = useTranslation();
  if (!issue) return null;
  return (
    <p role="status" className="mx-6 mb-4 flex items-start gap-2 rounded-lg border bg-muted px-4 py-2 text-sm max-[900px]:mx-5">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="break-words">{t(`store.${what}.${issue}`)}</span>
    </p>
  );
}
