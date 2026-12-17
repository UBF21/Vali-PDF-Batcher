import i18next from "i18next";
import type { ProfileRules } from "../profiles";
import { sanitizeRules } from "../profiles";
import { DEFAULT_SETTINGS, type Settings } from "../types";
import type { WatchConfig, WatchStartConfig } from "./types";

/**
 * Los ajustes con los que une la vigilancia: los de fábrica, el idioma de la app, las reglas del perfil y el destino
 * de la vigilancia (spec G §3.3). El orden manual no tiene sentido sin una persona: se cambia por el natural (decisión G3).
 */
export function watchSettingsOf(app: Pick<Settings, "language">, rules: ProfileRules, dest: string): { settings: Settings; manualOrder: boolean } {
  const r = sanitizeRules(rules);
  const manualOrder = (rules as { order?: string }).order === "manual";
  const settings: Settings = { ...DEFAULT_SETTINGS, language: app.language, ...r, destination: dest };
  if (manualOrder) settings.order = "natural";
  return { settings, manualOrder };
}

/** Carpeta de «procesados» si el perfil copia o mueve los originales: la elegida o `Procesados` dentro del destino (como el motor). */
export function processedDirOf(s: Pick<Settings, "originals" | "originalsDir">, dest: string): string | null {
  if (s.originals === "keep") return null;
  const chosen = s.originalsDir.trim();
  return chosen !== "" ? chosen : `${dest.replace(/[\\/]+$/, "")}\\Procesados`;
}

/** Lo que Rust valida y vigila. */
export function startConfigOf(c: WatchConfig, s: Settings): WatchStartConfig {
  return {
    folder: c.folder,
    recursive: c.recursive,
    quietSecs: c.quietSecs,
    minDocs: c.minDocs,
    maxWaitMins: c.maxWaitMins,
    dest: c.dest,
    originalsDir: processedDirOf(s, c.dest),
    encryptOutput: s.encryptOutput,
  };
}

/** Lo que impide arrancar antes de preguntar al motor (que valida rutas): falta carpeta o destino, perfil borrado o cifrado. */
export function uiReject(c: WatchConfig, rules: ProfileRules | null, profileName: string): string | null {
  if (c.folder.trim() === "") return i18next.t("watch.reject.noFolder");
  if (c.dest.trim() === "") return i18next.t("engine.watch.destMissing");
  if (!rules) return i18next.t("watch.state.paused", { reason: i18next.t("watch.reject.profileGone", { name: profileName }) });
  if (rules.encryptOutput) return i18next.t("watch.reject.encrypt");
  return null;
}
