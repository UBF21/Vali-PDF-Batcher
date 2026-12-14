/** Mismos topes que el motor (src-tauri/src/encrypt.rs: MAX_PASSWORD_BYTES): una clave de más de 127 bytes UTF-8 se rechaza. */
export const MAX_PASSWORD_BYTES = 127;

/** Caracteres de control (saltos de línea incluidos): el motor los rechaza y aquí se avisa antes. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export type PasswordProblem = "needOne" | "mismatch" | "tooLong" | "badChar";

export interface PasswordCheck {
  /** Lo que impide continuar (clave de `encrypt.dialog.<problem>`); `null` = se puede cifrar. */
  problem: PasswordProblem | null;
  /** Empieza o termina con un espacio: no impide nada, pero suele ser un descuido. */
  edgeSpaces: boolean;
}

const bytes = (s: string): number => new TextEncoder().encode(s).length;

/**
 * Revisa lo escrito en el diálogo: al menos una clave (de apertura o de permisos), la de apertura repetida igual,
 * sin pasarse de 127 bytes ni llevar caracteres de control. Es pura: no guarda ni imprime nada.
 */
export function checkPasswords(user: string, repeat: string, owner: string): PasswordCheck {
  const edgeSpaces = [user, owner].some((p) => p !== "" && p !== p.trim());
  let problem: PasswordProblem | null = null;
  if (user === "" && owner === "") problem = "needOne";
  else if ([user, owner].some((p) => CONTROL.test(p))) problem = "badChar";
  else if ([user, owner].some((p) => bytes(p) > MAX_PASSWORD_BYTES)) problem = "tooLong";
  else if (user !== repeat) problem = "mismatch";
  return { problem, edgeSpaces };
}

export type Strength = "short" | "ok" | "good";

/** Fortaleza orientativa: el largo manda (menos de 8 es corta) y mezclar tipos de carácter la sube. */
export function passwordStrength(pw: string): Strength {
  const len = [...pw].length;
  if (len < 8) return "short";
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return len >= 16 || (len >= 12 && kinds >= 2) ? "good" : "ok";
}
