import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { DEFAULT_SETTINGS } from "./types";

/** ¿Está marcada la casilla de la etiqueta que contiene `text`? */
const checkedFor = (out: string, text: string) =>
  out
    .split("<label")
    .find((l) => l.includes(text))
    ?.includes("checked") ?? false;

const html = (s: typeof DEFAULT_SETTINGS) => renderToStaticMarkup(<RulesPanel s={s} onChange={() => undefined} disabled={false} />);

describe("RulesPanel", () => {
  it("muestra el límite guardado y no avisa", () => {
    const out = html(DEFAULT_SETTINGS);
    expect(out).toContain('value="50"');
    expect(out).not.toContain("Indica al menos un límite");
  });
  it("muestra la holgura y la opción de «excede» con sus valores", () => {
    const out = html({ ...DEFAULT_SETTINGS, maxBytes: 10 * 1048576, slackPercent: 8 });
    expect(out).toContain("Holgura del límite de peso (%)");
    expect(out).toContain('value="8"');
    expect(checkedFor(out, "«excede»")).toBe(true);
  });
  it("con la opción desactivada el casillero no está marcado", () => {
    const out = html({ ...DEFAULT_SETTINGS, exceedsIgnoresSlack: false });
    expect(checkedFor(out, "«excede»")).toBe(false);
  });
  it("sin ningún límite avisa para poder corregirlo", () => {
    expect(html({ ...DEFAULT_SETTINGS, maxPages: null, maxBytes: null })).toContain("Indica al menos un límite");
  });
});

describe("RulesPanel · duplicados y variables", () => {
  it("muestra «Verificar duplicados» y lo marca solo si está activo", () => {
    expect(html(DEFAULT_SETTINGS)).toContain("Verificar duplicados");
    const checked = (out: string) => out.split("<input").filter((i) => i.includes("checkbox") && i.includes("checked")).length;
    expect(checked(html({ ...DEFAULT_SETTINGS, checkDuplicates: true }))).toBe(checked(html(DEFAULT_SETTINGS)) + 1);
  });
  it("la ayuda de la plantilla lista {carpeta}", () => {
    expect(html(DEFAULT_SETTINGS)).toContain("{carpeta}");
  });
});

describe("RulesPanel · originales y marcadores (static)", () => {
  it("ofrece «Qué hacer con los originales» con dejar como valor por defecto", () => {
    const out = html(DEFAULT_SETTINGS);
    expect(out).toContain("Qué hacer con los originales");
    expect(out).toContain("Dejarlos donde están");
    expect(out).toContain("Copiarlos a una carpeta");
    expect(out).toContain("Moverlos a una carpeta");
    expect(out).toMatch(/<option value="keep" selected/);
  });
  it("con «dejar» no muestra la carpeta de originales", () => {
    expect(html(DEFAULT_SETTINGS)).not.toContain("Carpeta de originales");
  });
  it("con «mover» muestra la carpeta (por defecto Procesados) y la garantía de seguridad", () => {
    const out = html({ ...DEFAULT_SETTINGS, originals: "move" });
    expect(out).toContain("Carpeta de originales");
    expect(out).toContain("Procesados");
    expect(out).toContain("su copia está verificada");
    expect(out).toMatch(/<option value="move" selected/);
  });
  it("con una carpeta elegida la muestra", () => {
    expect(html({ ...DEFAULT_SETTINGS, originals: "copy", originalsDir: "D:/Mis originales" })).toContain("D:/Mis originales");
  });
  it("«Añadir marcadores por documento» viene marcada y se desmarca con la opción apagada", () => {
    expect(checkedFor(html(DEFAULT_SETTINGS), "Añadir marcadores por documento")).toBe(true);
    expect(checkedFor(html({ ...DEFAULT_SETTINGS, bookmarks: false }), "Añadir marcadores por documento")).toBe(false);
  });
});

describe("RulesPanel · perfil activo (spec §7.5)", () => {
  const profiles = { options: [{ id: "default", name: "Predeterminado" }, { id: "f", name: "Facturas" }], activeId: "f", modified: false, onApply: () => undefined };
  const withProfiles = (p = profiles) => renderToStaticMarkup(<RulesPanel s={DEFAULT_SETTINGS} onChange={() => undefined} disabled={false} profiles={p} />);

  it("sin perfiles no muestra el selector (el panel sigue igual)", () => {
    expect(html(DEFAULT_SETTINGS)).not.toContain("Perfil");
  });
  it("con perfiles muestra el selector con el activo elegido", () => {
    const out = withProfiles();
    expect(out).toContain("Perfil");
    expect(out).toContain("Predeterminado");
    expect(out).toMatch(/<option value="f" selected[^>]*>Facturas<\/option>/);
  });
  it("si las reglas ya no coinciden con el perfil lo dice", () => {
    expect(withProfiles({ ...profiles, modified: true })).toContain("Facturas (modificado)");
    expect(withProfiles()).not.toContain("modificado");
  });
});
