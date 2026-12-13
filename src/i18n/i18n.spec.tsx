// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memo, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import i18next, { applyLanguagePref, changeLanguage, currentLocale, initI18n } from "./index";
import { DEFAULT_LOCALE, LANGUAGE_PREFS, LOCALES, LOCALE_CODES, resources } from "./resources";
import { useLocale } from "./useLocale";
import { formatBytes, formatPages } from "../format";

describe("catálogos", () => {
  it("los idiomas declarados tienen catálogo y el español es el de por defecto", () => {
    expect(LOCALE_CODES).toEqual(LOCALES.map((l) => l.code));
    // En el paquete principal solo va el idioma por defecto; los demás se descargan bajo demanda (catalogs.ts).
    expect(Object.keys(resources)).toEqual([DEFAULT_LOCALE]);
    expect(DEFAULT_LOCALE).toBe("es");
    expect(LANGUAGE_PREFS).toEqual(["system", "es", "en"]);
  });
});

describe("initI18n / changeLanguage", () => {
  it("empieza en español en las pruebas y cambia al instante, de forma síncrona", () => {
    expect(currentLocale()).toBe("es");
    expect(i18next.t("common.undo")).toBe("Deshacer");
    changeLanguage("en");
    expect(currentLocale()).toBe("en");
    expect(i18next.t("common.undo")).toBe("Undo");
    expect(document.documentElement.lang).toBe("en");
  });

  it("applyLanguagePref resuelve «Automático» con el idioma de Windows", async () => {
    expect(await applyLanguagePref("en")).toBe("en");
    expect(await applyLanguagePref("es")).toBe("es");
    expect(await applyLanguagePref("klingon")).toBe(await applyLanguagePref("system"));
  });

  it("llamar de nuevo a initI18n solo cambia el idioma", () => {
    initI18n("en");
    expect(currentLocale()).toBe("en");
    expect(i18next.isInitialized).toBe(true);
  });

  it("interpola y pluraliza como el producto espera", () => {
    expect(i18next.t("undo.removed", { count: 1 })).toBe("Se quitó 1 documento de la lista.");
    expect(i18next.t("undo.removed", { count: 7 })).toBe("Se quitaron 7 documentos de la lista.");
    changeLanguage("en");
    expect(i18next.t("undo.removed", { count: 1 })).toBe("1 document was removed from the list.");
    expect(i18next.t("undo.removed", { count: 7 })).toBe("7 documents were removed from the list.");
  });

  it("el formato {{x, bytes}} sigue al idioma del texto", () => {
    expect(i18next.t("engine.recut.singleDoc", { real: 11_953_766, max: 10_485_760 })).toContain("11,4 MB");
    changeLanguage("en");
    expect(i18next.t("engine.recut.singleDoc", { real: 11_953_766, max: 10_485_760 })).toContain("11.4 MB");
  });

  it("las funciones de formato globales siguen al idioma activo y en español son idénticas a las de siempre", () => {
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatPages(1)).toBe("1 pág");
    expect(formatPages(1247)).toBe("1 247 págs");
    changeLanguage("en");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatPages(1)).toBe("1 page");
    expect(formatPages(1247)).toBe("1,247 pages");
  });
});

afterEach(cleanup);

describe("useLocale", () => {
  const Label = memo(function Label() {
    const { t, locale, fmt } = useLocale();
    return (
      <p>
        {t("common.undo")} · {locale} · {fmt.bytes(1536)}
      </p>
    );
  });

  it("cambiar el idioma repinta un componente memo sin remontar el árbol (el estado de un hermano se conserva)", async () => {
    function App() {
      const [text, setText] = useState("");
      return (
        <div>
          <input aria-label="nota" value={text} onChange={(e) => setText(e.target.value)} />
          <Label />
        </div>
      );
    }
    render(<App />);
    await userEvent.type(screen.getByLabelText("nota"), "hola");
    expect(screen.getByText("Deshacer · es · 1,5 KB")).toBeTruthy();
    act(() => changeLanguage("en"));
    expect(screen.getByText("Undo · en · 1.5 KB")).toBeTruthy();
    expect((screen.getByLabelText("nota") as HTMLInputElement).value).toBe("hola");
  });
});
