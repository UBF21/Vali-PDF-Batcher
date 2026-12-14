import { useEffect, useState } from "react";
import { api } from "./api";

/**
 * Sincroniza con Rust el ajuste «Mantener en la bandeja al cerrar» y el idioma (textos del menú y del tooltip de la bandeja).
 * Se llama al terminar de cargar los ajustes y en cada cambio. Devuelve si la X debe ocultar la ventana: el ajuste está encendido
 * Y Rust confirma que el icono existe (si no pudo crearse, la X sigue cerrando la app: nunca se oculta sin forma de volver).
 */
export function useTraySync(ready: boolean, keepInTray: boolean, locale: string): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    void Promise.resolve()
      .then(() => api.setTrayPrefs(keepInTray, locale))
      .then((st) => {
        if (!gone) setActive(st?.keep === true && st.active === true);
      })
      .catch(() => {
        if (!gone) setActive(false);
      });
    return () => {
      gone = true;
    };
  }, [ready, keepInTray, locale]);
  return keepInTray && active;
}
