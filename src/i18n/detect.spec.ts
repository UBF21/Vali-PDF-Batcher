import { describe, expect, it } from "vitest";
import { asLanguagePref, detectLocale, effectiveLocale } from "./detect";
import { asLocaleCode } from "./locale";

describe("detectLocale", () => {
  it("el primer idioma soportado de la lista gana", () => {
    expect(detectLocale(["es-MX"])).toBe("es");
    expect(detectLocale(["es-AR", "en-US"])).toBe("es");
    expect(detectLocale(["fr", "en-GB"])).toBe("en");
    expect(detectLocale(["en_US"])).toBe("en");
    expect(detectLocale(["EN"])).toBe("en");
  });
  it("sin ningún idioma soportado, o sin lista, cae a español", () => {
    expect(detectLocale(["fr", "de-DE"])).toBe("es");
    expect(detectLocale([])).toBe("es");
    expect(detectLocale(undefined)).toBe("es");
    expect(detectLocale(["", "  "])).toBe("es");
  });
});

describe("effectiveLocale / asLanguagePref", () => {
  it("«Automático» sigue al idioma de Windows; un idioma fijado manda sobre Windows", () => {
    expect(effectiveLocale("system", ["en-US"])).toBe("en");
    expect(effectiveLocale("system", ["fr-FR"])).toBe("es");
    expect(effectiveLocale("es", ["en-US"])).toBe("es");
    expect(effectiveLocale("en", ["es-ES"])).toBe("en");
  });
  it("un valor desconocido se trata como Automático", () => {
    expect(asLanguagePref("klingon")).toBe("system");
    expect(asLanguagePref(undefined)).toBe("system");
    expect(asLanguagePref(3)).toBe("system");
    expect(asLanguagePref("en")).toBe("en");
    expect(effectiveLocale("klingon", ["en"])).toBe("en");
  });
  it("asLocaleCode acota cualquier etiqueta a un idioma soportado", () => {
    expect(asLocaleCode("en-GB")).toBe("en");
    expect(asLocaleCode("pt-BR")).toBe("es");
    expect(asLocaleCode(undefined)).toBe("es");
    expect(asLocaleCode(null)).toBe("es");
  });
});
