// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./i18n";

const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme }) }));
vi.mock("./api", () => ({ api: { loadStore: vi.fn(async () => ({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 0 } })), saveStore: vi.fn(async () => undefined) } }));
import { SettingsView } from "./SettingsView";
import { DEFAULT_SETTINGS } from "./types";

afterEach(cleanup);

function setup(over: Partial<typeof DEFAULT_SETTINGS> = {}, entries = 0) {
  const props = {
    settings: { ...DEFAULT_SETTINGS, ...over },
    onPatch: vi.fn(),
    history: { limit: 200, entries: Array.from({ length: entries }, () => ({}) as never), clear: vi.fn(), setLimit: vi.fn() },
    onShowWelcome: vi.fn(),
  };
  render(<SettingsView {...props} />);
  return props;
}

describe("SettingsView", () => {
  it("es una pantalla con título y sus grupos", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Ajustes" })).toBeTruthy();
    for (const g of ["Apariencia", "Al cargar documentos", "Avisos", "Historial", "Memoria", "Ayuda"]) expect(screen.getByRole("heading", { level: 2, name: g })).toBeTruthy();
  });

  it("el interruptor de subcarpetas refleja el ajuste y lo cambia", async () => {
    const p = setup({ includeSubfolders: true });
    const sw = screen.getByRole("switch", { name: "Incluir subcarpetas" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(sw);
    expect(p.onPatch).toHaveBeenCalledWith({ includeSubfolders: false });
  });

  it("el interruptor de la notificación refleja el ajuste y lo cambia", async () => {
    const p = setup({ notifyOnFinish: false });
    const sw = screen.getByRole("switch", { name: "Notificar al terminar una unión" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(sw);
    expect(p.onPatch).toHaveBeenCalledWith({ notifyOnFinish: true });
  });

  it("«Mantener en la bandeja al cerrar» viene apagado, vive en su grupo y se enciende desde el interruptor", async () => {
    const p = setup();
    expect(screen.getByRole("heading", { level: 2, name: "Bandeja del sistema" })).toBeTruthy();
    const sw = screen.getByRole("switch", { name: "Mantener en la bandeja al cerrar" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(sw);
    expect(p.onPatch).toHaveBeenCalledWith({ keepInTray: true });
  });

  it("el interruptor de la bandeja refleja el ajuste encendido", () => {
    setup({ keepInTray: true });
    expect(screen.getByRole("switch", { name: "Mantener en la bandeja al cerrar" }).getAttribute("aria-checked")).toBe("true");
  });

  it("el tema usa el mismo dato que el menú lateral", async () => {
    setup();
    const dark = screen.getByRole("radio", { name: "Oscuro" });
    expect(dark.getAttribute("data-state")).toBe("on");
    await userEvent.click(screen.getByRole("radio", { name: "Claro" }));
    expect(setTheme).toHaveBeenCalledWith("light");
  });

  it("el límite del historial cambia el del historial y «Vaciar» solo aparece si hay ejecuciones", async () => {
    setup();
    expect(screen.getByRole("combobox", { name: "Ejecuciones que se conservan" }).textContent).toContain("200");
    expect(screen.queryByRole("button", { name: "Vaciar historial" })).toBeNull();
    cleanup();
    setup({}, 3);
    expect(screen.getByRole("button", { name: "Vaciar historial" })).toBeTruthy();
  });

  it("«Ver la bienvenida» la reabre", async () => {
    const p = setup();
    await userEvent.click(screen.getByRole("button", { name: "Ver la bienvenida" }));
    expect(p.onShowWelcome).toHaveBeenCalled();
  });

  it("no repite las reglas de la unión (límites, orden, salida)", () => {
    setup();
    for (const rule of [/Máx\. páginas/, /Orden/, /Plantilla/, /originales/i]) expect(screen.queryByLabelText(rule)).toBeNull();
  });
});

describe("SettingsView · idioma", () => {
  it("el grupo «Idioma» va primero y ofrece Automático, Español y English", async () => {
    setup();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toBe("Idioma");
    const select = screen.getByRole("combobox", { name: "Idioma de la aplicación" });
    expect(select.textContent).toContain("Automático");
    await userEvent.click(select);
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Automático", "Español", "English"]);
  });

  it("con Automático dice qué idioma resulta; fijado, no", () => {
    setup({ language: "system" });
    expect(screen.getByText(/Automático sigue al idioma de Windows. El cambio se aplica al instante. Ahora: Español./)).toBeTruthy();
    cleanup();
    setup({ language: "es" });
    expect(screen.queryByText(/Ahora:/)).toBeNull();
  });

  it("elegir English guarda la preferencia", async () => {
    const p = setup({ language: "es" });
    await userEvent.click(screen.getByRole("combobox", { name: "Idioma de la aplicación" }));
    await userEvent.click(await screen.findByRole("option", { name: "English" }));
    expect(p.onPatch).toHaveBeenCalledWith({ language: "en" });
  });

  it("al cambiar el idioma de la interfaz los textos del grupo cambian, y los nombres de idioma no se traducen", async () => {
    setup({ language: "en" });
    changeLanguage("en");
    await vi.waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Language" })).toBeTruthy());
    expect(screen.getByRole("combobox", { name: "App language" }).textContent).toContain("English");
    await userEvent.click(screen.getByRole("combobox", { name: "App language" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Automatic", "Español", "English"]);
  });

  it("el grupo «Memoria» explica y ofrece «Olvidar el orden manual»", async () => {
    setup();
    expect(screen.getByText("Orden manual recordado")).toBeTruthy();
    expect(screen.getByText("Se recuerda en este equipo qué documentos pusiste antes que otros.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Olvidar el orden manual" })).toBeTruthy();
  });
});
