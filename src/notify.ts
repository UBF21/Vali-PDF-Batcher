import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import i18next from "i18next";
import { bannerState } from "./report";
import type { Finished } from "./types";

/** Título y cuerpo de la notificación de fin de unión (spec §5.20). */
export function finishedMessage(f: Finished, leftOutCount = 0): { title: string; body: string } {
  const sealed = f.results.filter((r) => r.status === "sealed").length;
  const t = i18next.t.bind(i18next);
  const lots = t("notify.sealed", { count: sealed });
  switch (bannerState(f, leftOutCount)) {
    case "error":
      return { title: t("notify.errorTitle"), body: f.error ? t("notify.errorBody") : t("notify.errorNone") };
    case "cancelled":
      return { title: t("notify.cancelledTitle"), body: sealed > 0 ? t("notify.cancelledBody", { lots }) : t("notify.cancelledNone") };
    case "warnings":
      return { title: t("notify.warningsTitle"), body: t("notify.warningsBody", { lots }) };
    case "empty":
      return { title: t("notify.doneTitle"), body: t("notify.emptyBody") };
    default:
      return { title: t("notify.doneTitle"), body: t("notify.doneBody", { lots }) };
  }
}

/** ¿Hay que notificar? Solo con el ajuste activo y la ventana sin el foco (con el foco ya se ve el resultado). */
export const shouldNotify = (enabled: boolean, windowFocused: boolean): boolean => enabled && !windowFocused;

/** Notificación de Windows al terminar; todo fallo (sin permiso, sin servicio) se ignora: es solo un aviso accesorio. */
export async function notifyFinished(f: Finished, o: { enabled: boolean; focused: boolean; leftOutCount?: number }): Promise<boolean> {
  if (!shouldNotify(o.enabled, o.focused)) return false;
  try {
    const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
    if (!granted) return false;
    sendNotification(finishedMessage(f, o.leftOutCount ?? 0));
    return true;
  } catch {
    return false;
  }
}

/**
 * Notificación de la carpeta vigilada (spec G): sale aunque la ventana tenga el foco, porque la unión automática no la pidió nadie
 * delante de la pantalla. Reutiliza el permiso ya concedido; todo fallo se ignora.
 */
export async function notifyWatch(body: string): Promise<boolean> {
  try {
    const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
    if (!granted) return false;
    sendNotification({ title: i18next.t("watch.notification.title"), body });
    return true;
  } catch {
    return false;
  }
}
