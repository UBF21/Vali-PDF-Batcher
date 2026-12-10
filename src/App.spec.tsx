// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { api, onAnalyzeProgress, onFinished, onProgress, pickFolder } from "./api";
import { DEFAULT_SETTINGS, type Settings } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("./api", () => ({
  api: {
    loadStore: vi.fn(),
    saveStore: vi.fn(),
    createSamplePdfs: vi.fn(),
    expandPaths: vi.fn(),
    analyzePdfs: vi.fn(),
    planLots: vi.fn(),
    checkTemplate: vi.fn(),
    findDuplicates: vi.fn(),
  },
  onProgress: vi.fn(),
  onFinished: vi.fn(),
  onAnalyzeProgress: vi.fn(),
  pickPdfs: vi.fn(),
  pickFolder: vi.fn(),
  pickSavePath: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => undefined }),
}));

const mocked = vi.mocked(api);
const stored = (s: Partial<Settings>) => mocked.loadStore.mockResolvedValue({ ...DEFAULT_SETTINGS, ...s });

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  mocked.saveStore.mockResolvedValue(undefined);
  mocked.checkTemplate.mockResolvedValue(undefined);
  vi.mocked(onProgress).mockResolvedValue(() => undefined);
  vi.mocked(onFinished).mockResolvedValue(() => undefined);
  vi.mocked(onAnalyzeProgress).mockResolvedValue(() => undefined);
});
afterEach(cleanup);

const renderApp = () =>
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );

describe("App", () => {
  it("la primera vez muestra la bienvenida y al saltarla guarda onboarded=true", async () => {
    stored({ onboarded: false });
    renderApp();
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Saltar" }));
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("settings", expect.objectContaining({ onboarded: true })));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("si ya se vio la bienvenida no se muestra", async () => {
    stored({ onboarded: true });
    renderApp();
    expect(await screen.findByRole("heading", { name: "Nuevo lote" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("la bienvenida elige destino y «Probar con un ejemplo» carga el lote conservando onboarded", async () => {
    stored({ onboarded: false, destination: "" });
    vi.mocked(pickFolder).mockResolvedValue("C:/elegida");
    mocked.createSamplePdfs.mockResolvedValue({ paths: ["C:/t/a.pdf"], password: "pw", encrypted: "c.pdf", damaged: "d.pdf", destination: "C:/t/salida" });
    mocked.expandPaths.mockImplementation(async (p) => p);
    mocked.analyzePdfs.mockResolvedValue([]);
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    await user.click(screen.getByRole("button", { name: /Elegir carpeta/ }));
    await within(screen.getByRole("dialog")).findByText("C:/elegida");
    await user.click(screen.getByRole("button", { name: "Probar con un ejemplo" }));
    await waitFor(() => expect(mocked.expandPaths).toHaveBeenCalledWith(["C:/t/a.pdf"]));
    const last = mocked.saveStore.mock.calls.at(-1)?.[1] as Settings;
    expect(last).toMatchObject({ onboarded: true, destination: "C:/elegida" });
  });

  it("Ctrl+2 abre la ayuda y Ctrl+1 vuelve a los lotes", async () => {
    stored({ onboarded: true });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}2{/Control}");
    expect(await screen.findByRole("heading", { level: 1, name: "Ayuda" })).toBeTruthy();
    await user.keyboard("{Control>}1{/Control}");
    expect(await screen.findByRole("heading", { name: "Nuevo lote" })).toBeTruthy();
  });

  it("«Ver la bienvenida» desde la ayuda la vuelve a abrir", async () => {
    stored({ onboarded: true });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}2{/Control}");
    await user.click(await screen.findByRole("button", { name: /Ver la bienvenida/ }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("la barra lateral arranca plegada y el botón del encabezado la expande", async () => {
    stored({ onboarded: true });
    const user = userEvent.setup();
    const { container } = renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    const state = () => container.querySelector("[data-slot=sidebar][data-state]")?.getAttribute("data-state");
    expect(state()).toBe("collapsed");
    await user.click(screen.getByRole("button", { name: "Plegar o expandir el menú" }));
    expect(state()).toBe("expanded");
  });
});
