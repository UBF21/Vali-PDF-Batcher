import i18next from "i18next";
import { api } from "../api";
import { describeError } from "../errors";
import { effectiveLocale } from "../i18n/detect";
import { resolveProfileRules } from "../profileOps";
import type { Profile } from "../profiles";
import type { Settings } from "../types";
import type { ProcessedKey, WatchConfig, WatchNoticeEvent, WatchStateEvent } from "./types";
import { startConfigOf, uiReject, watchSettingsOf } from "./watchConfig";

/** Perfil y ajustes con los que une una corrida automática, o el motivo para pausar (perfil borrado, cifrado). */
export type BatchSetup = { ok: true; settings: Settings; profile: { id: string; name: string }; manualOrder: boolean } | { ok: false; error: string };

/** Resuelve el perfil de la vigilancia en el momento de usarlo (spec §3.3: si se borró, la vigilancia se pausa). */
export function setupOf(config: WatchConfig, profiles: Profile[], app: Pick<Settings, "language">): BatchSetup {
  const rules = resolveProfileRules(profiles, config.profileId);
  const name = profiles.find((p) => p.id === config.profileId)?.name ?? config.profileId;
  const rejected = uiReject(config, rules, name);
  if (rejected || !rules) return { ok: false, error: rejected ?? "" };
  const { settings, manualOrder } = watchSettingsOf(app, rules, config.dest);
  return { ok: true, settings, profile: { id: config.profileId, name }, manualOrder };
}

export type StartResult = { ok: true; state: WatchStateEvent; manualOrder: boolean } | { ok: false; error: string };

/** Comprueba la configuración aquí y en el motor (rutas, enlaces, red, sistema, destino) y arranca el sondeo. */
export async function startWatch(config: WatchConfig, profiles: Profile[], app: Pick<Settings, "language">, ignore: ProcessedKey[]): Promise<StartResult> {
  const setup = setupOf(config, profiles, app);
  if (!setup.ok) return setup;
  try {
    const state = await api.watchStart(startConfigOf(config, setup.settings), ignore, effectiveLocale(app.language));
    return { ok: true, state, manualOrder: setup.manualOrder };
  } catch (e) {
    return { ok: false, error: describeError(e) };
  }
}

/** Motivo de una pausa que viene de Rust (carpeta desaparecida, ilegible), en el idioma actual. */
export function reasonText(s: WatchStateEvent): string {
  const reason = s.reason ? i18next.t(s.reason.code, { ...s.reason.params, defaultValue: s.reason.code }) : i18next.t("engine.watch.folderGone");
  return i18next.t("watch.state.paused", { reason: reason.replace(/\.$/, "") });
}

/** Texto del aviso único de la vigilancia. */
export function noticeText(n: WatchNoticeEvent): string {
  return n.kind === "cloudOnly" ? i18next.t("watch.notice.cloudOnly", { count: n.paths.length }) : i18next.t("watch.notice.overflow");
}
