import i18next from "i18next";
import { joinList } from "./i18n/format";
import type { EngineMsg, Finished, LotResult } from "./types";

/** Letra de la parte de un lote re-cortado por peso: 1 → «», 2 → «b», 3 → «c»… */
export function partLetter(part: number | undefined): string {
  const p = part ?? 1;
  return p <= 1 ? "" : String.fromCharCode("a".charCodeAt(0) + Math.min(p, 26) - 1);
}

/** Cómo se llama un lote: `3`, `3b`, `3c`. */
export const lotLabel = (n: number, part?: number): string => `${n}${partLetter(part)}`;

/** Un lote del plan que se dividió, con las partes en las que quedó. */
export interface RecutGroup {
  n: number;
  /** Las partes, en orden (la inicial primero). */
  parts: LotResult[];
  /** Peso real del primer intento (el que superó el límite) y el límite. */
  firstBytes: number;
  limitBytes: number;
}

/** Los lotes re-cortados por peso del resultado, en el orden en que salieron. */
export function recutGroups(results: LotResult[]): RecutGroup[] {
  const out: RecutGroup[] = [];
  for (const r of results) {
    if (!r.recut) continue;
    const found = out.find((g) => g.n === r.n);
    if (found) found.parts.push(r);
    else out.push({ n: r.n, parts: [r], firstBytes: r.recut.firstBytes, limitBytes: r.recut.limitBytes });
  }
  return out;
}

/** Cuántos lotes del plan se re-cortaron (no cuántas partes salieron). */
export const recutCount = (results: LotResult[]): number => recutGroups(results).length;

/** «3 y 3b» / «3, 3b y 3c» en el idioma activo. */
export function partsList(group: RecutGroup): string {
  return joinList(
    group.parts.map((p) => lotLabel(p.n, p.part)),
    i18next.t("engine.list.and"),
  );
}

/** Traduce un mensaje del motor al idioma ACTUAL; `engine.raw` (texto ajeno, p. ej. del sistema) pasa tal cual. */
export function renderMsg(m: EngineMsg): string {
  if (m.code === "engine.raw") return m.params?.text ?? "";
  return i18next.t(m.code, { ...m.params, defaultValue: "" }) as string;
}

/** Aviso de un lote en el idioma actual: sus mensajes con código si los hay, si no el texto que trajo el motor. */
export function warningText(r: LotResult): string | null {
  const msgs = r.warningMsgs ?? [];
  const text = msgs.length > 0 ? msgs.map(renderMsg).filter(Boolean).join(" · ") : (r.warning ?? "");
  return text === "" ? null : text;
}

/** Texto original de la herramienta (qpdf, PDFium, el sistema) que acompaña a un mensaje ya traducido: el «detalle técnico». */
export function techDetail(m: EngineMsg | null | undefined): string | null {
  const raw = m?.params?.raw;
  return typeof raw === "string" && raw.trim() !== "" ? raw : null;
}

/** Nombre base del PDF de entrada al que se refiere un error (lo averigua el motor comparando con las rutas del lote), o null. */
export function errorFile(m: EngineMsg | null | undefined): string | null {
  const file = m?.params?.file;
  return typeof file === "string" && file.trim() !== "" ? file : null;
}

/** «Archivo: a.pdf» en el idioma actual, o null si el error no nombra ningún archivo. */
export function fileLabel(m: EngineMsg | null | undefined): string | null {
  const file = errorFile(m);
  return file === null ? null : (i18next.t("engine.report.errorFile", { file }) as string);
}

/** Motivo de un lote fallido en el idioma actual, sin el archivo. */
export function errorReason(r: LotResult): string | null {
  const text = r.errorMsg ? renderMsg(r.errorMsg) : (r.error ?? "");
  return text === "" ? null : text;
}

/** Motivo de un lote fallido en el idioma actual; si el motor averiguó qué PDF falló, termina en « · Archivo: a.pdf». */
export function errorText(r: LotResult): string | null {
  const reason = errorReason(r);
  const file = fileLabel(r.errorMsg);
  return reason !== null && file !== null ? `${reason} · ${file}` : reason;
}

/** El resultado trae algún lote re-cortado (para mostrar la sección y el resumen). */
export const hasRecut = (f: Finished): boolean => f.results.some((r) => r.recut != null);

/** Qué se verificó de un lote (clave de `result.verified.*`); `null` con el nivel rápido o sin dato: no se muestra nada. */
export function verifiedKey(v: LotResult["verified"]): "standard" | "full" | "partial" | "failed" | null {
  return v === "standard" || v === "full" || v === "partial" || v === "failed" ? v : null;
}
