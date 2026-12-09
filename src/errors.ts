const FALLBACK = "Ocurrió un error inesperado.";
const NO_BACKEND = "Esta acción solo funciona en la aplicación de escritorio.";

function rawMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string") return e.message;
  return "";
}

/** Texto en español para un error de `invoke`: conserva los mensajes del backend y traduce los de serde/IPC. */
export function describeError(e: unknown): string {
  const msg = rawMessage(e).replace(/^(\s*Error:\s*)+/, "").trim();
  if (!msg) return FALLBACK;
  if (/unknown command|Command \S+ not found|reading 'invoke'|__TAURI_INTERNALS__/i.test(msg)) return NO_BACKEND;
  if (/^invalid args /i.test(msg)) return "La aplicación envió datos no válidos al motor. Reinicia la aplicación e inténtalo de nuevo.";
  const missing = /missing field `([^`]+)`/i.exec(msg);
  if (missing) return `Falta un dato obligatorio («${missing[1]}»).`;
  if (/invalid type/i.test(msg)) return "Un dato tiene un formato no válido.";
  if (/invalid value|unknown (variant|field)/i.test(msg)) return "Un dato tiene un valor no válido.";
  return msg;
}
