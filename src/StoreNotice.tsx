import { Info } from "lucide-react";
import type { StoreIssue } from "./versioned";

const TEXT: Record<"profiles" | "history", Record<Exclude<StoreIssue, null>, string>> = {
  profiles: {
    corrupt: "El archivo de perfiles estaba dañado y no se pudo leer: se empezó solo con «Predeterminado».",
    repaired: "Se descartaron perfiles dañados del archivo; los demás se conservan.",
    future: "Los perfiles los guardó una versión más nueva de la aplicación: puedes verlos, pero los cambios no se guardarán.",
  },
  history: {
    corrupt: "El archivo del historial estaba dañado y no se pudo leer: se empezó con un historial vacío.",
    repaired: "Se descartaron entradas dañadas del historial; las demás se conservan.",
    future: "El historial lo guardó una versión más nueva de la aplicación: puedes verlo, pero los cambios no se guardarán.",
  },
};

/** Aviso no bloqueante sobre el estado de un almacén de datos (dañado, reparado o de una versión futura). */
export function StoreNotice({ what, issue }: { what: "profiles" | "history"; issue: StoreIssue }) {
  if (!issue) return null;
  return (
    <p role="status" className="mx-6 mb-4 flex items-start gap-2 rounded-lg border bg-muted px-4 py-2 text-sm max-[900px]:mx-5">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="break-words">{TEXT[what][issue]}</span>
    </p>
  );
}
