import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { defaultDestination, resolveDefaultDestination, type DestinationReason } from "./destination";
import type { DestinationHint } from "./destinationHint";
import type { Settings } from "./types";

interface Deps {
  ready: boolean;
  destination: string;
  lastDestination: string;
  paths: string[];
  patch: (p: Partial<Settings>) => void;
}

/** ¿La última carpeta usada sigue existiendo, es local y se puede escribir? Cualquier fallo de la consulta cuenta como «no». */
async function lastIsUsable(last: string): Promise<boolean> {
  if (!last) return false;
  try {
    const s = await api.dirStatus(last);
    return s.exists && s.writable && s.local;
  } catch {
    return false;
  }
}

/** Cada motivo tiene su propia pista: la carpeta común no está «junto a tus archivos» (están en subcarpetas suyas). */
const hintOf = (reason: DestinationReason): DestinationHint => reason;

/**
 * Sin carpeta de destino elegida, propone una (spec I §3.2): `«carpeta»\Unidos` si todos los PDFs vienen de la misma; con varios
 * orígenes, la última carpeta usada si sigue siendo utilizable y, si no, el ancestro común. Solo se propone una vez por conjunto de
 * rutas: si la persona vacía el destino a propósito no se vuelve a sugerir hasta que cambie la lista. Devuelve la pista que explica
 * el valor puesto (o `none` si no hay propuesta); desaparece en cuanto la persona cambia el destino.
 */
export function useDefaultDestination({ ready, destination, lastDestination, paths, patch }: Deps): DestinationHint | null {
  const [made, setMade] = useState<{ key: string; dir: string; reason: DestinationReason } | null>(null);
  const suggestedFor = useRef("");
  const key = paths.join("\n");
  useEffect(() => {
    if (!ready || destination || paths.length === 0 || suggestedFor.current === key) return;
    suggestedFor.current = key;
    let alive = true;
    let settled = false;
    // Con un solo origen la última carpeta no entra en juego: no se consulta el disco.
    void (defaultDestination(paths) ? Promise.resolve(false) : lastIsUsable(lastDestination)).then((usable) => {
      if (!alive) return;
      settled = true;
      const r = resolveDefaultDestination(paths, lastDestination, (d) => usable && d === lastDestination);
      setMade({ key, ...r });
      if (r.dir) patch({ destination: r.dir });
    });
    return () => {
      alive = false;
      // La propuesta quedó a medias (cambió algo antes de la respuesta): se podrá volver a proponer.
      if (!settled && suggestedFor.current === key) suggestedFor.current = "";
    };
  }, [ready, destination, lastDestination, paths, key, patch]);
  if (!made || made.key !== key) return null;
  if (destination === "") return made.reason === "none" ? "none" : null;
  return destination === made.dir ? hintOf(made.reason) : null;
}
