import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnalyzeProgress, BlankPage, DocInfo, Settings } from "../types";
import { markedPages, measurable, omittedPages, withOmissions } from "./blankDerive";
import { useBlankDetection } from "./useBlankDetection";

/** Lo que la detección necesita de los ajustes (reglas de perfil, spec C). */
export type BlankSettings = Pick<Settings, "blankAction" | "blankSensitivity" | "blankAutoOmit">;

interface Analysis {
  paths: string[];
  docs: DocInfo[];
}

export interface BlankPages {
  /** Páginas detectadas por ruta (solo documentos de la lista actual con alguna). */
  detected: Record<string, BlankPage[]>;
  /** Cuántas páginas se detectaron en total. */
  detectedCount: number;
  /** La detección está en marcha (progreso en `progress`). */
  searching: boolean;
  progress: AnalyzeProgress | null;
  /** Documentos que no se pudieron medir (dañados, cambiaron…). */
  failed: number;
  /** Fallo de la propia detección (el motor no contestó…); aparte del plan. */
  error: string | null;
  /** Páginas que se omiten de la unión por ruta (confirmadas, o las «en blanco» si se omite sin revisar). */
  omitted: Record<string, number[]>;
  /** Páginas detectadas que NO se omiten por ruta (solo para la nota del reporte). */
  marked: Record<string, number[]>;
  /** Lo marcado en la hoja la última vez (ausente = nunca se revisó ese documento). */
  confirmed: Record<string, number[]>;
  /** Guarda lo que la persona dejó marcado en la hoja de revisión (`path` → páginas a omitir); recalcula el plan. */
  confirm: (choices: Record<string, number[]>) => void;
  /** Los documentos con sus páginas omitidas aplicadas (`omitPages`); la misma lista si no se omite nada. */
  applyTo: (docs: DocInfo[]) => DocInfo[];
}

/**
 * Detección y elección de páginas en blanco (spec C). Solo hace algo con la acción distinta de «nada»: apagada no llama al motor ni
 * lee ninguna página. NADA se omite hasta que la persona lo confirma en la hoja, salvo «Omitir sin revisar», que omite solo las páginas
 * «en blanco» (las «casi» siempre se conservan).
 */
export function useBlankPages(analysis: Analysis | null, settings: BlankSettings, passwords: Record<string, string>): BlankPages {
  const { blankAction: action, blankSensitivity: sensitivity, blankAutoOmit: noReview } = settings;
  const on = action !== "none";
  const passwordsRef = useRef(passwords);
  passwordsRef.current = passwords;
  const targets = useMemo(() => (on && analysis ? analysis.docs.filter(measurable) : []), [on, analysis]);
  const { detected, searching, progress, failed, error } = useBlankDetection(on, targets, sensitivity, passwordsRef);
  const [confirmed, setConfirmed] = useState<Record<string, number[]>>({});

  // Cambiar la sensibilidad cambia lo detectado, y apagar la función descarta lo elegido: lo confirmado antes ya no vale.
  useEffect(() => setConfirmed({}), [sensitivity, on]);

  const omitted = useMemo(() => omittedPages({ action, noReview, detected, confirmed }), [action, noReview, detected, confirmed]);
  const marked = useMemo(() => markedPages(detected, omitted), [detected, omitted]);
  const detectedCount = useMemo(() => Object.values(detected).reduce((n, pages) => n + pages.length, 0), [detected]);
  const confirm = useCallback((choices: Record<string, number[]>) => setConfirmed((prev) => ({ ...prev, ...choices })), []);
  const applyTo = useCallback((docs: DocInfo[]) => withOmissions(docs, omitted), [omitted]);

  return { detected, detectedCount, searching, progress, failed, error, omitted, marked, confirmed, confirm, applyTo };
}
