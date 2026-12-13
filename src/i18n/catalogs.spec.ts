import i18next from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyLanguagePref, changeLanguage } from ".";
import { catalogLoaded, ensureCatalog, forgetCatalogForTests, registerCatalog, type CatalogLoader } from "./catalogs";
import en from "../locales/en.json";

afterEach(() => {
  registerCatalog("en", en);
  changeLanguage("es");
});

describe("catálogos bajo demanda", () => {
  it("el catálogo del idioma por defecto está siempre; los demás se piden una sola vez", async () => {
    expect(catalogLoaded("es")).toBe(true);
    forgetCatalogForTests("en");
    expect(catalogLoaded("en")).toBe(false);
    expect(i18next.exists("common.undo", { lng: "en", fallbackLng: false })).toBe(false);
    const load = vi.fn<CatalogLoader>(async () => en);
    await Promise.all([ensureCatalog("en", { en: load }), ensureCatalog("en", { en: load })]);
    await ensureCatalog("en", { en: load });
    expect(load).toHaveBeenCalledTimes(1);
    expect(i18next.t("common.undo", { lng: "en" })).toBe("Undo");
  });

  it("applyLanguagePref descarga el catálogo con el glob real y solo entonces cambia de idioma", async () => {
    forgetCatalogForTests("en");
    const done = applyLanguagePref("en");
    expect(i18next.language).toBe("es");
    expect(await done).toBe("en");
    expect(i18next.t("common.undo")).toBe("Undo");
  });

  it("un idioma sin archivo no rompe: se sirve con los de respaldo", async () => {
    await expect(ensureCatalog("zz", {})).resolves.toBeUndefined();
    expect(catalogLoaded("zz")).toBe(false);
  });
});
