import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { api, onBlankProgress } from "../api";
import { describeError } from "../errors";
import type { AnalyzeProgress, BlankPage, BlankResult, BlankSensitivity, DocInfo } from "../types";
import { cacheKey } from "./blankDerive";

type Cache = Map<string, { key: string; result: BlankResult }>;

/** Guarda lo medido por archivo; un archivo que cambió mientras se medía (tamaño o fecha distintos) se descarta y se repetirá. */
function remember(cache: Cache, wanted: Map<string, DocInfo>, results: BlankResult[], sensitivity: BlankSensitivity): void {
  for (const r of results) {
    const doc = wanted.get(r.path);
    if (!doc || doc.size !== r.size || doc.modified !== r.modified) continue;
    cache.set(r.path, { key: cacheKey(doc, sensitivity), result: r });
  }
}

/** Escucha el progreso mientras dure la búsqueda; devuelve la baja. */
function listenProgress(isAlive: () => boolean, set: (p: AnalyzeProgress) => void): () => void {
  let unlisten: UnlistenFn | null = null;
  let gone = false;
  void onBlankProgress((p) => isAlive() && set(p))
    .then((un) => (gone ? un() : (unlisten = un)))
    .catch(() => undefined);
  return () => {
    gone = true;
    unlisten?.();
  };
}

export interface Detection {
  /** Páginas detectadas por ruta (solo documentos de la lista actual, con la sensibilidad actual y con alguna). */
  detected: Record<string, BlankPage[]>;
  searching: boolean;
  progress: AnalyzeProgress | null;
  /** Documentos de la lista que no se pudieron medir. */
  failed: number;
  error: string | null;
}

/** Documentos de `targets` que aún no tienen resultado válido para esta sensibilidad. */
const pendingOf = (cache: Cache, targets: DocInfo[], sensitivity: BlankSensitivity): DocInfo[] =>
  targets.filter((d) => cache.get(d.path)?.key !== cacheKey(d, sensitivity));

/** Lo que hay medido para `targets`: las páginas detectadas por ruta y cuántos documentos fallaron. */
function summarize(cache: Cache, targets: DocInfo[], sensitivity: BlankSensitivity): { detected: Record<string, BlankPage[]>; failed: number } {
  const detected: Record<string, BlankPage[]> = {};
  let failed = 0;
  for (const d of targets) {
    const hit = cache.get(d.path);
    if (hit?.key !== cacheKey(d, sensitivity)) continue;
    if (hit.result.error) failed++;
    else if (hit.result.pages.length > 0) detected[d.path] = hit.result.pages;
  }
  return { detected, failed };
}

interface Handlers {
  onProgress: (p: AnalyzeProgress) => void;
  onResults: (r: BlankResult[]) => void;
  onError: (message: string) => void;
  onFinish: () => void;
}

/** Pide la detección de `fresh` al motor y atiende sus avisos mientras siga viva; devuelve la baja (que además cancela lo pendiente). */
function launch(fresh: DocInfo[], sensitivity: BlankSensitivity, passwords: Record<string, string>, h: Handlers): () => void {
  let alive = true;
  const stopListening = listenProgress(() => alive, h.onProgress);
  const pw = Object.fromEntries(fresh.filter((d) => passwords[d.path]).map((d) => [d.path, passwords[d.path]]));
  api
    .detectBlankPages(
      fresh.map((d) => d.path),
      pw,
      sensitivity,
    )
    .then((results) => h.onResults(results))
    .catch((e) => alive && h.onError(describeError(e)))
    .finally(() => alive && h.onFinish());
  return () => {
    alive = false;
    stopListening();
    // La lista cambió (o se apagó): lo que quedaba por medir ya no hace falta.
    void api.cancelBlank().catch(() => undefined);
  };
}

/**
 * Lanza la búsqueda de páginas en blanco sobre `targets` mientras `on`, con caché por (archivo, tamaño, fecha, sensibilidad): lo ya medido
 * no se vuelve a leer. Con `on` falso no llama al motor. Si la lista cambia o se apaga, cancela lo que quedaba por medir.
 */
export function useBlankDetection(on: boolean, targets: DocInfo[], sensitivity: BlankSensitivity, passwords: MutableRefObject<Record<string, string>>): Detection {
  const cache = useRef<Cache>(new Map());
  const [version, setVersion] = useState(0);
  const [progress, setProgress] = useState<AnalyzeProgress | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Una firma estable evita relanzar por cambios que no afectan a qué documentos se miden ni con qué sensibilidad.
  const signature = useMemo(() => targets.map((d) => `${d.path}|${cacheKey(d, sensitivity)}`).join("\n"), [targets, sensitivity]);

  useEffect(() => {
    const fresh = on ? pendingOf(cache.current, targets, sensitivity) : [];
    setSearching(fresh.length > 0);
    setProgress(fresh.length > 0 ? { done: 0, total: fresh.length } : null);
    if (fresh.length === 0) return;
    setError(null);
    const wanted = new Map(fresh.map((d) => [d.path, d]));
    return launch(fresh, sensitivity, passwords.current, {
      onProgress: setProgress,
      onResults: (results) => {
        // Lo medido sirve aunque la lista haya cambiado mientras tanto (se guarda por archivo).
        remember(cache.current, wanted, results, sensitivity);
        setVersion((v) => v + 1);
      },
      onError: setError,
      onFinish: () => {
        setSearching(false);
        setProgress(null);
      },
    });
    // `signature` resume qué documentos y con qué sensibilidad; `targets` cambia de identidad con cada análisis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, signature]);

  return useMemo(() => {
    const { detected, failed } = on ? summarize(cache.current, targets, sensitivity) : { detected: {}, failed: 0 };
    return { detected, failed, searching, progress, error };
    // `version` cambia cuando llegan resultados nuevos a la caché.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, targets, sensitivity, version, searching, progress, error]);
}
