import { describe, expect, it } from "vitest";
import { checkPasswords, MAX_PASSWORD_BYTES, passwordStrength } from "./encryptPassword";

describe("checkPasswords", () => {
  it("exige al menos una clave", () => {
    expect(checkPasswords("", "", "").problem).toBe("needOne");
  });
  it("acepta solo la de apertura repetida igual, o solo la de permisos", () => {
    expect(checkPasswords("clave-e2e", "clave-e2e", "").problem).toBeNull();
    expect(checkPasswords("", "", "clave-e2e").problem).toBeNull();
  });
  it("detecta que la repetición no coincide", () => {
    expect(checkPasswords("clave-e2e", "clave-e2f", "").problem).toBe("mismatch");
  });
  it("rechaza saltos de línea y caracteres de control", () => {
    expect(checkPasswords("a\nb", "a\nb", "").problem).toBe("badChar");
    expect(checkPasswords("", "", "a\u0000b").problem).toBe("badChar");
  });
  it("cuenta bytes UTF-8, no letras: 127 caben y 128 no", () => {
    expect(MAX_PASSWORD_BYTES).toBe(127);
    expect(checkPasswords("a".repeat(127), "a".repeat(127), "").problem).toBeNull();
    expect(checkPasswords("a".repeat(128), "a".repeat(128), "").problem).toBe("tooLong");
    expect(checkPasswords("ñ".repeat(64), "ñ".repeat(64), "").problem).toBe("tooLong");
  });
  it("avisa de los espacios en los bordes sin impedir nada", () => {
    const c = checkPasswords(" clave-e2e", " clave-e2e", "");
    expect(c.edgeSpaces).toBe(true);
    expect(c.problem).toBeNull();
  });
});

describe("passwordStrength", () => {
  it("es corta, aceptable o buena según largo y variedad", () => {
    expect(passwordStrength("abc")).toBe("short");
    expect(passwordStrength("abcdefgh")).toBe("ok");
    expect(passwordStrength("Abcdefgh1234")).toBe("good");
    expect(passwordStrength("a".repeat(16))).toBe("good");
  });
});
