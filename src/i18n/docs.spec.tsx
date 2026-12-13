// @vitest-environment jsdom
import i18next from "i18next";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocsView } from "../DocsView";
import { changeLanguage } from ".";
import { docsLoaded, ensureDocs, registerDocsBundle, resetDocsForTests, type DocsLoader } from "./docs";
import enDocs from "../locales/en.docs.json";
import esDocs from "../locales/es.docs.json";

const restore = (): void => {
  registerDocsBundle("es", esDocs);
  registerDocsBundle("en", enDocs);
};

describe("la ayuda se carga bajo demanda", () => {
  beforeEach(() => resetDocsForTests(["es", "en"]));
  afterEach(() => {
    cleanup();
    restore();
    changeLanguage("es");
  });

  it("sin cargar, el catálogo principal no trae la ayuda; ensureDocs la pide una sola vez por idioma", async () => {
    expect(docsLoaded("es")).toBe(false);
    expect(i18next.exists("docs.topic.empezar.title", { lng: "es" })).toBe(false);
    const load = vi.fn<DocsLoader>(async () => esDocs);
    await Promise.all([ensureDocs("es", { es: load }), ensureDocs("es", { es: load })]);
    await ensureDocs("es", { es: load });
    expect(load).toHaveBeenCalledTimes(1);
    expect(i18next.t("docs.topic.empezar.title" as never, { lng: "es" })).toBe(esDocs.docs.topic.empezar.title);
    expect(docsLoaded("en")).toBe(false);
  });

  it("DocsView pinta el encabezado mientras llega la ayuda y luego los temas", async () => {
    let release: (v: Record<string, unknown>) => void = () => undefined;
    const slow = new Promise<Record<string, unknown>>((r) => (release = r));
    const loaders: Record<string, DocsLoader> = { es: () => slow };
    const p = ensureDocs("es", loaders);
    render(<DocsView onShowWelcome={() => undefined} onTrySample={() => undefined} />);
    expect(screen.queryByText(esDocs.docs.topic.empezar.title)).toBeNull();
    await act(async () => {
      release(esDocs);
      await p;
    });
    await waitFor(() => expect(screen.getAllByText(esDocs.docs.topic.empezar.title).length).toBeGreaterThan(0));
  });

  it("al cambiar de idioma en caliente se descarga la ayuda del nuevo idioma y se repinta", async () => {
    registerDocsBundle("es", esDocs);
    render(<DocsView onShowWelcome={() => undefined} onTrySample={() => undefined} />);
    expect(screen.getAllByText(esDocs.docs.topic.empezar.title).length).toBeGreaterThan(0);
    expect(docsLoaded("en")).toBe(false);
    // En las pruebas el import dinámico real también funciona (es el mismo glob que usa la app).
    act(() => changeLanguage("en"));
    await waitFor(() => expect(screen.getAllByText(enDocs.docs.topic.empezar.title).length).toBeGreaterThan(0));
    expect(docsLoaded("en")).toBe(true);
    expect(screen.queryByText(esDocs.docs.topic.empezar.title)).toBeNull();
  });

  it("un idioma sin archivo de ayuda propio usa la ayuda de los idiomas de respaldo", async () => {
    const loaders: Record<string, DocsLoader> = { en: async () => enDocs, es: async () => esDocs };
    await ensureDocs("zz", loaders);
    expect(docsLoaded("zz")).toBe(true);
    expect(docsLoaded("en")).toBe(true);
  });
});
