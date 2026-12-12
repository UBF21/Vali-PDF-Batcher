import i18next from "i18next";

function rawMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string") return e.message;
  return "";
}

/** Error del motor con código (`{"code","params","text"}`): se traduce al idioma ACTUAL; sin catálogo, su texto. */
function engineError(msg: string): string | null {
  if (!msg.startsWith('{"code"')) return null;
  try {
    const m = JSON.parse(msg) as { code?: unknown; params?: Record<string, string>; text?: unknown };
    if (typeof m.code !== "string") return null;
    if (m.code === "engine.raw") return m.params?.text ?? (typeof m.text === "string" ? m.text : "");
    const translated = i18next.t(m.code, { ...m.params, defaultValue: "" }) as string;
    return translated !== "" ? translated : typeof m.text === "string" ? m.text : null;
  } catch {
    return null;
  }
}

/** Texto en el idioma activo para un error de `invoke`: traduce los mensajes con código del motor y los de serde/IPC; el resto pasa tal cual. */
export function describeError(e: unknown): string {
  const msg = rawMessage(e).replace(/^(\s*Error:\s*)+/, "").trim();
  if (!msg) return i18next.t("errors.fallback");
  const coded = engineError(msg);
  if (coded !== null) return coded;
  if (/unknown command|Command \S+ not found|reading 'invoke'|__TAURI_INTERNALS__/i.test(msg)) return i18next.t("errors.noBackend");
  if (/^invalid args /i.test(msg)) return i18next.t("errors.invalidArgs");
  const missing = /missing field `([^`]+)`/i.exec(msg);
  if (missing) return i18next.t("errors.missingField", { field: missing[1] });
  if (/invalid type/i.test(msg)) return i18next.t("errors.invalidType");
  if (/invalid value|unknown (variant|field)/i.test(msg)) return i18next.t("errors.invalidValue");
  return msg;
}
