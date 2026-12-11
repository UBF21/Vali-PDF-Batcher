import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { bannerState } from "./report";
import type { Finished } from "./types";

/** Título y cuerpo de la notificación de fin de unión (spec §5.20). */
export function finishedMessage(f: Finished, leftOutCount = 0): { title: string; body: string } {
  const sealed = f.results.filter((r) => r.status === "sealed").length;
  const lots = `${sealed} ${sealed === 1 ? "lote unido" : "lotes unidos"}`;
  switch (bannerState(f, leftOutCount)) {
    case "error":
      return { title: "La unión no se completó", body: f.error ? "Hubo un error: abre la aplicación para ver el detalle." : "Ningún lote se pudo unir." };
    case "cancelled":
      return { title: "Unión cancelada", body: sealed > 0 ? `${lots} antes de cancelar.` : "No se unió ningún lote." };
    case "warnings":
      return { title: "Unión terminada con avisos", body: `${lots}. Abre la aplicación para revisar los avisos.` };
    case "empty":
      return { title: "Unión terminada", body: "No había nada que unir." };
    default:
      return { title: "Unión terminada", body: `${lots}.` };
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
