// @vitest-environment jsdom
// CA7: añadir un idioma solo requiere sus catálogos y UNA entrada en LOCALES. Se prueba con el idioma de juguete «xx»
// (copia del inglés con «¡» delante; no se distribuye): aquí se declara en LOCALES y se le dan sus dos catálogos; nada más del código cambia.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18next from "i18next";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme }) }));

import { DocsView } from "../DocsView";
import { paletteCommands } from "../paletteCommands";
import { SettingsView } from "../SettingsView";
import { sanitizeSettings } from "../settings";
import { DEFAULT_SETTINGS } from "../types";
import { LANGUAGE_PREFS, LOCALES, LOCALE_CODES } from "./resources";
import { applyLanguagePref, changeLanguage, detectLocale, effectiveLocale } from ".";
import { catalogLoaded, ensureCatalog, registerCatalog, type CatalogLoader } from "./catalogs";
import { docsLoaded, ensureDocs, resetDocsForTests, registerDocsBundle, type DocsLoader } from "./docs";
import { flatten, incompletePlurals, keyDiff, variableDiff, type Tree } from "./guard/catalog";
import en from "../locales/en.json";
import enDocs from "../locales/en.docs.json";
import esDocs from "../locales/es.docs.json";

/** Copia de un catálogo con «¡» delante de cada texto (las variables {{x}} quedan intactas). */
const toy = (tree: Tree): Tree => Object.fromEntries(Object.entries(tree).map(([k, v]) => [k, typeof v === "string" ? `¡${v}` : toy(v)]));
const xx = toy(en as Tree) as Record<string, unknown>;
const xxDocs = toy(enDocs as Tree) as Record<string, unknown>;
// «1 entrada en LOCALES»: se añade a las listas del propio módulo (las demás piezas las leen de ahí) y se retira al terminar.
const entry = { code: "xx", endonym: "Xxish" };
beforeAll(() => {
  (LOCALES as unknown as unknown[]).push(entry);
  (LOCALE_CODES as unknown as string[]).push("xx");
  (LANGUAGE_PREFS as unknown as string[]).push("xx");
  (i18next.options.supportedLngs as string[]).push("xx");
});
afterAll(() => {
  (LOCALES as unknown as unknown[]).pop();
  (LOCALE_CODES as unknown as string[]).pop();
  (LANGUAGE_PREFS as unknown as string[]).pop();
  (i18next.options.supportedLngs as string[]).pop();
});
const loaders = { xx: (async () => xx) as CatalogLoader };

afterEach(() => {
  cleanup();
  changeLanguage("es");
});

describe("idioma de juguete «xx»", () => {
  it("sus dos catálogos pasan las mismas guardias que los reales (claves, variables, plurales)", () => {
    const flatXx = { ...flatten(xx as Tree), ...flatten(xxDocs as Tree) };
    const flatEn = { ...flatten(en as Tree), ...flatten(enDocs as Tree) };
    expect(keyDiff(flatEn, flatXx)).toEqual({ missing: [], extra: [] });
    expect(variableDiff(flatEn, flatXx)).toEqual([]);
    expect(incompletePlurals(flatXx, "en")).toEqual({});
    expect(Object.values(flatXx).every((v) => v.startsWith("¡"))).toBe(true);
  });

  it("la detección, «Automático» y los ajustes lo reconocen solo por estar en LOCALES", () => {
    expect(detectLocale(["fr-FR", "xx-XX"])).toBe("xx");
    expect(effectiveLocale("system", ["xx"])).toBe("xx");
    expect(effectiveLocale("xx", ["es-ES"])).toBe("xx");
    expect(sanitizeSettings({ language: "xx" as never }).language).toBe("xx");
    // Un idioma que NO está registrado sigue cayendo al español.
    expect(effectiveLocale("system", ["zz"])).toBe("es");
    expect(sanitizeSettings({ language: "zz" as never }).language).toBe("system");
  });

  it("su catálogo se descarga bajo demanda y al aplicarlo la interfaz sale en xx; el respaldo es en → es", async () => {
    expect(catalogLoaded("xx")).toBe(false);
    await ensureCatalog("xx", loaders);
    expect(catalogLoaded("xx")).toBe(true);
    changeLanguage("xx" as never);
    expect(i18next.t("common.undo")).toBe("¡Undo");
    expect(i18next.t("undo.removed", { count: 7 })).toBe("¡7 documents were removed from the list.");
    // Respaldo: una clave que le falta a xx se sirve en inglés (y, si tampoco está en inglés, en español).
    i18next.removeResourceBundle("xx", "translation");
    i18next.addResourceBundle("xx", "translation", { common: { undo: "¡Undo" } });
    expect(i18next.t("common.undo")).toBe("¡Undo");
    expect(i18next.t("common.cancel")).toBe("Cancel");
    i18next.addResourceBundle("en", "translation", {}, true, true);
    await applyLanguagePref("es");
    expect(i18next.t("common.cancel")).toBe("Cancelar");
  });

  it("el selector de Ajustes y la paleta ofrecen xx y elegirlo guarda la preferencia", async () => {
    const onPatch = vi.fn();
    const history = { limit: 200, entries: [], clear: vi.fn(), setLimit: vi.fn() };
    render(<SettingsView settings={{ ...DEFAULT_SETTINGS, language: "es" }} onPatch={onPatch} history={history as never} onShowWelcome={vi.fn()} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Idioma de la aplicación" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Automático", "Español", "English", "Xxish"]);
    await userEvent.click(screen.getByRole("option", { name: "Xxish" }));
    expect(onPatch).toHaveBeenCalledWith({ language: "xx" });
    const ids = paletteCommands({ onLanguage: vi.fn() } as never).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["language-system", "language-es", "language-en", "language-xx"]));
  });

  it("la ayuda de xx se descarga bajo demanda y se muestra al abrirla; sin archivo propio usaría en/es", async () => {
    i18next.removeResourceBundle("xx", "translation");
    registerCatalog("xx", xx);
    resetDocsForTests(["es", "en", "xx"]);
    registerDocsBundle("es", esDocs);
    let release: (v: Record<string, unknown>) => void = () => undefined;
    const docLoaders: Record<string, DocsLoader> = { xx: () => new Promise((r) => (release = r)) };
    const inFlight = ensureDocs("xx", docLoaders);
    expect(docsLoaded("xx")).toBe(false);
    changeLanguage("xx" as never);
    render(<DocsView onShowWelcome={vi.fn()} onTrySample={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("¡Help"));
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    await act(async () => {
      release(xxDocs);
      await inFlight;
    });
    const first = (xxDocs as { docs: { topic: { empezar: { title: string } } } }).docs.topic.empezar.title;
    await waitFor(() => expect(screen.getAllByText(first).length).toBeGreaterThan(0));
    expect(first.startsWith("¡")).toBe(true);
    registerDocsBundle("en", enDocs);
  });
});
