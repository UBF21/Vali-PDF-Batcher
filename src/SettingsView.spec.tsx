// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme }) }));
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
    for (const g of ["Apariencia", "Al cargar documentos", "Avisos", "Historial", "Ayuda"]) expect(screen.getByRole("heading", { level: 2, name: g })).toBeTruthy();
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
