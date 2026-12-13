import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import i18next from "i18next";
import { toast } from "sonner";

/** Lo que el motor cuenta de los enlaces que no entraron al expandir carpetas (P9). */
export interface LinksNotice {
  skipped: number;
  rejected: number;
}

/** Los avisos que corresponden a un recuento (vacío si no hubo nada que avisar). Pura. */
export function linksMessages(n: LinksNotice): string[] {
  const out: string[] = [];
  if (n.skipped > 0) out.push(i18next.t("app.linksSkipped", { count: n.skipped }));
  if (n.rejected > 0) out.push(i18next.t("app.linksRejected", { count: n.rejected }));
  return out;
}

/** Avisa con un mensaje (toast) de los enlaces simbólicos omitidos o rechazados al añadir carpetas. Fuera de Tauri no hace nada. */
export function useLinksNotice(): void {
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    try {
      void listen<LinksNotice>("paths-links", (e) => linksMessages(e.payload).forEach((m) => toast.info(m)))
        .then((un) => (gone ? un() : (off = un)))
        .catch(() => undefined);
    } catch {
      /* sin ventana Tauri (pruebas, navegador): no hay eventos */
    }
    return () => {
      gone = true;
      off?.();
    };
  }, []);
}
