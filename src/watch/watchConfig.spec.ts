import { describe, expect, it } from "vitest";
import { changeLanguage } from "../i18n";
import { defaultRules } from "../profiles";
import { DEFAULT_SETTINGS } from "../types";
import { processedDirOf, startConfigOf, uiReject, watchSettingsOf } from "./watchConfig";
import { DEFAULT_WATCH_CONFIG } from "./watchStore";

const cfg = { ...DEFAULT_WATCH_CONFIG, folder: "C:\\Entrada", dest: "C:\\Salida" };

describe("ajustes de la unión automática", () => {
  it("mezcla fábrica, idioma de la app, reglas del perfil y el destino de la vigilancia", () => {
    const { settings, manualOrder } = watchSettingsOf({ language: "en" }, { ...defaultRules(), maxPages: 12, template: "Auto_{n}", checkDuplicates: true }, "C:\\Salida");
    expect(settings).toMatchObject({ language: "en", checkDuplicates: true, maxPages: 12, template: "Auto_{n}", destination: "C:\\Salida", encryptOutput: false });
    expect(manualOrder).toBe(false);
  });

  it("el orden manual se sustituye por el natural con aviso (G3)", () => {
    const r = watchSettingsOf({ language: "es" }, { ...defaultRules(), order: "manual" }, "C:\\S");
    expect(r.manualOrder).toBe(true);
    expect(r.settings.order).toBe("natural");
  });

  it("la carpeta de procesados es la elegida o Procesados dentro del destino; con «dejar» no hay", () => {
    expect(processedDirOf({ originals: "keep", originalsDir: "C:\\P" }, "C:\\S")).toBeNull();
    expect(processedDirOf({ originals: "move", originalsDir: "" }, "C:\\S\\")).toBe("C:\\S\\Procesados");
    expect(processedDirOf({ originals: "copy", originalsDir: " D:\\P " }, "C:\\S")).toBe("D:\\P");
  });

  it("lo que viaja a Rust lleva la carpeta de procesados y el cifrado del perfil para que lo rechace también allí", () => {
    const s = { ...DEFAULT_SETTINGS, originals: "move" as const, encryptOutput: true };
    expect(startConfigOf(cfg, s)).toEqual({ folder: "C:\\Entrada", recursive: true, quietSecs: 30, minDocs: 5, maxWaitMins: 30, dest: "C:\\Salida", originalsDir: "C:\\Salida\\Procesados", encryptOutput: true });
  });
});

describe("rechazos antes de arrancar", () => {
  it("sin carpeta, sin destino, perfil borrado o con cifrado de salida", () => {
    expect(uiReject({ ...cfg, folder: " " }, defaultRules(), "x")).toBe("Elige la carpeta a vigilar.");
    expect(uiReject({ ...cfg, dest: "" }, defaultRules(), "x")).toBe("Elige la carpeta de destino.");
    expect(uiReject(cfg, null, "Facturas")).toBe("En pausa: el perfil «Facturas» ya no existe");
    expect(uiReject(cfg, { ...defaultRules(), encryptOutput: true }, "x")).toBe("No se puede vigilar con el cifrado de salida activo: nadie podría escribir la contraseña.");
    expect(uiReject(cfg, defaultRules(), "x")).toBeNull();
  });

  it("en inglés", () => {
    changeLanguage("en");
    expect(uiReject(cfg, { ...defaultRules(), encryptOutput: true }, "x")).toBe("Watching is not possible with output encryption on: nobody could type the password.");
  });
});
