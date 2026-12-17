// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { api, onAnalyzeProgress, onFinished, onLaunchRequest, onProgress, pickFolder } from "./api";
import { rulesOf } from "./profiles";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan, type Settings } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";
import { pickOption } from "./testUi";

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
    startMerge: vi.fn(),
    openPath: vi.fn(),
    revealPath: vi.fn(),
    dirStatus: vi.fn(),
    takeLaunchRequest: vi.fn(),
    watchStart: vi.fn(),
    watchStop: vi.fn(),
    watchAck: vi.fn(),
    cancelMerge: vi.fn(),
  },
  onWatchState: vi.fn(async () => () => undefined),
  onWatchBatch: vi.fn(async () => () => undefined),
  onWatchNotice: vi.fn(async () => () => undefined),
  onProgress: vi.fn(),
  onFinished: vi.fn(),
  onAnalyzeProgress: vi.fn(),
  pickPdfs: vi.fn(),
  pickFolder: vi.fn(),
  pickSavePath: vi.fn(),
  onCloseRequested: vi.fn(async () => () => undefined),
  onTrayExitRequested: vi.fn(async () => () => undefined),
  onLaunchRequest: vi.fn(),
  destroyWindow: vi.fn(),
}));
// NumberFlow anima con el DOM real del navegador y en jsdom falla al repintar el contador del cierre de la escena.
vi.mock("@number-flow/react", () => ({ default: ({ value, suffix = "" }: { value: number; suffix?: string }) => <span>{`${value}${suffix}`}</span> }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
// El manejador de «soltar archivos» queda a mano para cargar documentos en las pruebas.
const dnd = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (cb: (e: { payload: unknown }) => void) => {
      dnd.handler = cb;
      return () => undefined;
    },
  }),
}));

const mocked = vi.mocked(api);
let emitFinished: (f: Finished) => void;
/** Ajustes guardados y, si se quiere, el contenido de los almacenes de perfiles e historial. */
const stored = (s: Partial<Settings>, other: { profiles?: unknown; history?: unknown } = {}) =>
  mocked.loadStore.mockImplementation(async (name: string) => (name === "settings" ? { ...DEFAULT_SETTINGS, ...s } : name === "profiles" ? (other.profiles ?? null) : (other.history ?? null)) as never);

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
  mocked.startMerge.mockResolvedValue(undefined);
  mocked.findDuplicates.mockResolvedValue([]);
  vi.mocked(onProgress).mockResolvedValue(() => undefined);
  vi.mocked(onFinished).mockImplementation(async (cb) => {
    emitFinished = cb;
    return () => undefined;
  });
  vi.mocked(onAnalyzeProgress).mockResolvedValue(() => undefined);
  vi.mocked(onLaunchRequest).mockResolvedValue(() => undefined);
  mocked.takeLaunchRequest.mockResolvedValue({ paths: [], dest: null, profile: null, ignored: [], notices: [] });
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

  it("abierta con documentos desde otra aplicación no muestra la bienvenida (ni marca onboarded) y los carga", async () => {
    stored({ onboarded: false });
    mocked.takeLaunchRequest.mockResolvedValue({ paths: ["C:/t/a.pdf"], dest: null, profile: null, ignored: [], notices: [] });
    mocked.expandPaths.mockImplementation(async (p) => p);
    mocked.analyzePdfs.mockResolvedValue([]);
    mocked.planLots.mockResolvedValue({ plan: { lots: [], excluded: [] }, unlocked: [] } as never);
    renderApp();
    await waitFor(() => expect(mocked.expandPaths).toHaveBeenCalledWith(["C:/t/a.pdf"], true));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocked.saveStore).not.toHaveBeenCalledWith("settings", expect.objectContaining({ onboarded: true }));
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
    await waitFor(() => expect(mocked.expandPaths).toHaveBeenCalledWith(["C:/t/a.pdf"], true));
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

// --- Perfiles e historial (lote D) --------------------------------------------------------------

const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: 10, status: "ok", modified: 1700000000 });
const planOf = (docs: DocInfo[]): OrderedPlan => ({
  docs,
  plan: {
    lots: [{ n: 1, docs: docs.map((_, i) => i), pages: docs.length * 10, estBytes: 100, exceeds: false }],
    pending: [],
    stats: { lots: 1, pages: docs.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
  },
});
const profilesRaw = { schemaVersion: 1, activeId: "default", profiles: [{ id: "f", name: "Facturas", rules: rulesOf({ ...DEFAULT_SETTINGS, maxPages: 20, order: "size" }), updatedAt: 1 }] };
const lastSaved = (name: string) => mocked.saveStore.mock.calls.filter((c) => c[0] === name).at(-1)?.[1] as Record<string, unknown> | undefined;
const sealed1: Finished = {
  results: [{ n: 1, file: "C:/out/Lote_001.pdf", pages: 10, bytes: 100, status: "sealed", error: null, docs: [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 10, startPage: 1, endPage: 10, size: 100 }] }],
  cancelled: false,
  error: null,
};

async function loadDocs(dropped = ["C:/in/a.pdf"], enabled = true) {
  mocked.expandPaths.mockImplementation(async (p) => p);
  mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => ({ ...doc(p.split("/").pop()!), path: p })));
  mocked.planLots.mockImplementation(async (docs) => planOf(docs));
  await screen.findByRole("heading", { name: "Nuevo lote" });
  await waitFor(() => expect(dnd.handler).not.toBeNull());
  act(() => dnd.handler!({ payload: { type: "drop", paths: dropped } }));
  // Con todo el conjunto de pruebas en paralelo la CPU va justa: más margen que el 1 s por defecto.
  await screen.findByRole("button", { name: /^Unir/ }, { timeout: 5000 });
  // Sin destino propuesto, «Unir» sigue deshabilitado: la persona tiene que elegir carpeta.
  if (enabled) await waitFor(() => expect((screen.getByRole("button", { name: /^Unir/ }) as HTMLButtonElement).disabled).toBe(false));
}
const limitField = () => screen.getByRole("textbox", { name: "Máx. páginas por lote" }) as HTMLInputElement;

describe("App: destino por defecto y tema", () => {
  it("sin destino elegido, al cargar PDFs propone «Unidos» junto a ellos y lo guarda (spec §5.4)", async () => {
    stored({ onboarded: true, destination: "" });
    renderApp();
    await loadDocs();
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("settings", expect.objectContaining({ destination: "C:/in/Unidos" })));
  });
  it("con varios orígenes propone la última carpeta usada si sigue existiendo y lo explica (spec I §3.2)", async () => {
    stored({ onboarded: true, destination: "", lastDestination: "D:/Salida" });
    mocked.dirStatus.mockResolvedValue({ exists: true, writable: true, local: true });
    renderApp();
    await loadDocs(["C:/in/a.pdf", "C:/otra/b.pdf"]);
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("settings", expect.objectContaining({ destination: "D:/Salida" })));
    expect(mocked.dirStatus).toHaveBeenCalledWith("D:/Salida");
    expect((await screen.findByTestId("dest-hint")).textContent).toBe("Sugerido: la última carpeta que usaste.");
  });
  it("con varios orígenes y la última carpeta ya inexistente no la usa: queda el ancestro común o «elige»", async () => {
    stored({ onboarded: true, destination: "", lastDestination: "E:/Desconectada" });
    mocked.dirStatus.mockResolvedValue({ exists: false, writable: false, local: true });
    renderApp();
    await loadDocs(["C:/in/a.pdf", "C:/otra/b.pdf"], false);
    expect((await screen.findByTestId("dest-hint")).textContent).toBe("Elige dónde guardar los lotes.");
    expect(mocked.saveStore).not.toHaveBeenCalledWith("settings", expect.objectContaining({ destination: "E:/Desconectada" }));
  });
  it("tras una unión que selló lotes, su carpeta pasa a ser la última usada; al elegir carpeta a mano también", async () => {
    stored({ onboarded: true, destination: "C:/out" });
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /^Unir/ }));
    act(() => emitFinished(sealed1));
    await waitFor(() => expect(lastSaved("settings")).toMatchObject({ destination: "C:/out", lastDestination: "C:/out" }));
  });
  it("una unión sin ningún lote sellado no cambia la última carpeta", async () => {
    stored({ onboarded: true, destination: "C:/out", lastDestination: "D:/Antes" });
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /^Unir/ }));
    act(() => emitFinished({ results: [{ ...sealed1.results[0], status: "failed", file: null, error: "No se pudo" }], cancelled: false, error: null }));
    await screen.findByRole("heading", { name: /La unión no se pudo completar|Unión terminada con avisos/ });
    expect(mocked.saveStore).not.toHaveBeenCalledWith("settings", expect.objectContaining({ lastDestination: "C:/out" }));
  });
  it("al elegir la carpeta en «Guardar en» queda como la última usada", async () => {
    stored({ onboarded: true, destination: "C:/out" });
    vi.mocked(pickFolder).mockResolvedValue("E:/Nueva");
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /Guardar en/ }));
    await waitFor(() => expect(lastSaved("settings")).toMatchObject({ destination: "E:/Nueva", lastDestination: "E:/Nueva" }));
  });
  it("con un destino ya elegido no lo cambia", async () => {
    stored({ onboarded: true, destination: "D:/mio" });
    renderApp();
    await loadDocs();
    expect(mocked.saveStore).not.toHaveBeenCalledWith("settings", expect.objectContaining({ destination: "C:/in/Unidos" }));
  });
  it("Ctrl+K abre la paleta de comandos y Intro ejecuta el comando elegido", async () => {
    Element.prototype.scrollIntoView ??= () => undefined;
    stored({ onboarded: true });
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Paleta de comandos" })).toBeTruthy();
    await userEvent.keyboard("ayuda{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: /Ayuda/i })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Paleta de comandos" })).toBeNull());
  });
  it("migra el tema guardado en los ajustes a next-themes y lo borra de ellos", async () => {
    stored({ onboarded: true, theme: "dark" });
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    expect(screen.getByRole("button", { name: "Apariencia" })).toBeTruthy();
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("settings", expect.objectContaining({ theme: "system" })));
  });
  it("recuerda si la barra lateral está plegada o expandida", async () => {
    window.localStorage.setItem("vali.sidebar", "1");
    stored({ onboarded: true });
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    expect(document.querySelector("[data-slot=sidebar-wrapper] [data-state]")?.getAttribute("data-state")).toBe("expanded");
    window.localStorage.removeItem("vali.sidebar");
  });
});

describe("App: perfiles e historial", () => {
  it("Ctrl+3 abre Perfiles y Ctrl+4 abre Historial", async () => {
    stored({ onboarded: true });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}3{/Control}");
    expect(await screen.findByRole("heading", { level: 1, name: "Perfiles" })).toBeTruthy();
    await user.keyboard("{Control>}4{/Control}");
    expect(await screen.findByRole("heading", { level: 1, name: "Historial" })).toBeTruthy();
    await user.keyboard("{Control>}1{/Control}");
    expect(await screen.findByRole("heading", { name: "Nuevo lote" })).toBeTruthy();
  });

  it("crear un perfil desde las reglas actuales lo guarda en el almacén de perfiles", async () => {
    stored({ onboarded: true, maxPages: 33 });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}3{/Control}");
    await user.type(await screen.findByRole("textbox", { name: "Nombre del perfil nuevo" }), "Mi perfil");
    await user.click(screen.getByRole("button", { name: "Crear desde las reglas actuales" }));
    await waitFor(() => expect(lastSaved("profiles")).toMatchObject({ schemaVersion: 1, profiles: [{ name: "Mi perfil", rules: { maxPages: 33 } }] }));
  });

  it("aplicar un perfil sin lote cambia las reglas guardadas, conserva el destino y vuelve a Lotes", async () => {
    stored({ onboarded: true, destination: "C:/mio" }, { profiles: profilesRaw });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}3{/Control}");
    await user.click(await screen.findByRole("button", { name: /Facturas/ }));
    await user.click(screen.getByRole("button", { name: "Aplicar al lote" }));
    expect(await screen.findByRole("heading", { name: "Nuevo lote" })).toBeTruthy();
    await waitFor(() => expect(lastSaved("settings")).toMatchObject({ maxPages: 20, order: "size", destination: "C:/mio" }));
    expect(lastSaved("profiles")).toMatchObject({ activeId: "f" });
  });

  it("con un lote cargado, aplicar un perfil pide confirmación y respeta «Cancelar»", async () => {
    // El simulacro de matchMedia dice «ventana angosta»: el panel se parte desplegado.
    stored({ onboarded: true, destination: "C:/mio", rulesPanelOpen: true }, { profiles: profilesRaw });
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await pickOption(user, "Perfil", "Facturas");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Facturas");
    expect(dialog.textContent).toMatch(/1 documento/);
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(limitField().value).toBe("50");
    await pickOption(user, "Perfil", "Facturas");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Aplicar perfil" }));
    await waitFor(() => expect(limitField().value).toBe("20"));
  });

  it("al terminar una unión se registra en el historial con su resultado y se ve en Ctrl+4", async () => {
    stored({ onboarded: true, destination: "C:/out" });
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /^Unir/ }));
    act(() => emitFinished(sealed1));
    await waitFor(() =>
      expect(lastSaved("history")).toMatchObject({ schemaVersion: 1, entries: [{ outcome: "ok", destination: "C:/out", profile: { name: "Predeterminado" }, totals: { lots: 1, pages: 10 } }] }),
    );
    expect(JSON.stringify(lastSaved("history"))).not.toContain("a.pdf");
    await user.keyboard("{Control>}4{/Control}");
    expect(within(await screen.findByRole("list", { name: "Ejecuciones" })).getByText("Correcta")).toBeTruthy();
  });

  it("si no se puede guardar el historial la unión sigue mostrando su resultado y solo se avisa", async () => {
    stored({ onboarded: true, destination: "C:/out" });
    mocked.saveStore.mockImplementation(async (name) => {
      if (name === "history") throw "disco lleno";
    });
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /^Unir/ }));
    act(() => emitFinished(sealed1));
    // El resultado llega tras el cierre animado de la escena (≈ 1,7 s).
    expect(await screen.findByText("Todo unido correctamente", {}, { timeout: 4000 })).toBeTruthy();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });

  it("datos dañados en los almacenes no impiden abrir la app ni las vistas", async () => {
    mocked.loadStore.mockImplementation(async (name: string) => {
      if (name === "settings") return { ...DEFAULT_SETTINGS, onboarded: true } as never;
      throw "dañado";
    });
    const user = userEvent.setup();
    renderApp();
    await screen.findByRole("heading", { name: "Nuevo lote" });
    await user.keyboard("{Control>}3{/Control}");
    expect((await screen.findByRole("status")).textContent).toMatch(/dañado/);
    await user.keyboard("{Control>}4{/Control}");
    expect(await screen.findByText(/Todavía no hay uniones registradas/)).toBeTruthy();
  });
});
