import { useEffect, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** ¿El sistema pide reducir el movimiento? Se actualiza en vivo; sin matchMedia (pruebas) devuelve false. */
export function useReducedMotion(): boolean {
  const mq = () => (typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(QUERY));
  const [reduced, setReduced] = useState(() => mq()?.matches ?? false);
  useEffect(() => {
    const m = mq();
    if (!m) return;
    const on = () => setReduced(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}
