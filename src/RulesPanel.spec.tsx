// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { isOn } from "./testUi";
import { DEFAULT_SETTINGS as BASE_SETTINGS, RULE_SECTIONS, type Settings } from "./types";

/** Todas las secciones abiertas: estas pruebas ejercitan cada regla. */
const DEFAULT_SETTINGS: Settings = { ...BASE_SETTINGS, rulesOpen: [...RULE_SECTIONS] };

afterEach(cleanup);

const show = (s: Settings, profiles?: Parameters<typeof RulesPanel>[0]["profiles"]) => render(<RulesPanel s={s} onChange={() => undefined} disabled={false} profiles={profiles} />);
const input = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const sw = (name: RegExp) => screen.getByRole("switch", { name });

describe("RulesPanel", () => {
  it("muestra el límite guardado y no avisa", () => {
    show(DEFAULT_SETTINGS);
    expect(input("Máx. páginas por lote").value).toBe("50");
    expect(screen.queryByText(/Indica al menos un límite/)).toBeNull();
  });
  it("muestra la holgura y la opción de «excede» con sus valores", () => {
    show({ ...DEFAULT_SETTINGS, maxBytes: 10 * 1048576, slackPercent: 8 });
    expect(screen.getByText("Holgura del límite de peso (%)")).toBeTruthy();
    expect(input(/Holgura del límite/).value).toBe("8");
    expect(isOn(sw(/«Excede»/))).toBe(true);
  });
  it("con la opción desactivada el interruptor no está marcado", () => {
    show({ ...DEFAULT_SETTINGS, exceedsIgnoresSlack: false });
    expect(isOn(sw(/«Excede»/))).toBe(false);
  });
  it("sin ningún límite avisa para poder corregirlo", () => {
    show({ ...DEFAULT_SETTINGS, maxPages: null, maxBytes: null });
    expect(screen.getByText(/Indica al menos un límite/)).toBeTruthy();
  });
});

describe("RulesPanel · duplicados y variables", () => {
  it("muestra «Verificar duplicados» y lo marca solo si está activo", () => {
    const { unmount } = show(DEFAULT_SETTINGS);
    expect(isOn(sw(/Verificar duplicados/))).toBe(false);
    unmount();
    show({ ...DEFAULT_SETTINGS, checkDuplicates: true });
    expect(isOn(sw(/Verificar duplicados/))).toBe(true);
  });
  it("el campo del nombre del lote tiene su ayuda de variables", () => {
    show(DEFAULT_SETTINGS);
    expect(input("Nombre del lote").value).toBe(DEFAULT_SETTINGS.template);
    expect(screen.getByRole("button", { name: /Ayuda: variables del nombre/ })).toBeTruthy();
  });
});

describe("RulesPanel · originales y marcadores", () => {
  it("ofrece «Qué hacer con los originales» con dejar como valor por defecto", () => {
    show(DEFAULT_SETTINGS);
    expect(screen.getByRole("combobox", { name: "Qué hacer con los originales" }).textContent).toContain("Dejarlos donde están");
  });
  it("con «dejar» no muestra la carpeta de originales", () => {
    show(DEFAULT_SETTINGS);
    expect(screen.queryByText("Carpeta de originales")).toBeNull();
  });
  it("con «mover» muestra la carpeta (por defecto Procesados) y la garantía de seguridad en su ayuda", () => {
    show({ ...DEFAULT_SETTINGS, originals: "move" });
    expect(screen.getByRole("combobox", { name: "Qué hacer con los originales" }).textContent).toContain("Moverlos a una carpeta");
    expect(screen.getByRole("button", { name: /Carpeta de originales: Procesados/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ayuda: originales/ })).toBeTruthy();
  });
  it("con una carpeta elegida la muestra", () => {
    show({ ...DEFAULT_SETTINGS, originals: "copy", originalsDir: "D:/Mis originales" });
    expect(screen.getByRole("button", { name: /Carpeta de originales: D:\/Mis originales/ })).toBeTruthy();
  });
  it("«Añadir marcadores por documento» viene marcada y se desmarca con la opción apagada", () => {
    const { unmount } = show(DEFAULT_SETTINGS);
    expect(isOn(sw(/Añadir marcadores por documento/))).toBe(true);
    unmount();
    show({ ...DEFAULT_SETTINGS, bookmarks: false });
    expect(isOn(sw(/Añadir marcadores por documento/))).toBe(false);
  });
});

describe("RulesPanel · perfil activo (spec §7.5)", () => {
  const profiles = { options: [{ id: "default", name: "Predeterminado" }, { id: "f", name: "Facturas" }], activeId: "f", modified: false, onApply: () => undefined };

  it("sin perfiles no muestra el selector (el panel sigue igual)", () => {
    show(DEFAULT_SETTINGS);
    expect(screen.queryByRole("combobox", { name: "Perfil" })).toBeNull();
  });
  it("con perfiles muestra el selector con el activo elegido", () => {
    show(DEFAULT_SETTINGS, profiles);
    expect(screen.getByRole("combobox", { name: "Perfil" }).textContent).toBe("Facturas");
  });
  it("si las reglas ya no coinciden con el perfil lo dice", () => {
    show(DEFAULT_SETTINGS, { ...profiles, modified: true });
    expect(screen.getByRole("combobox", { name: "Perfil" }).textContent).toBe("Facturas (modificado)");
  });
});
