// @vitest-environment jsdom
// Recorrido completo de la aplicación con el idioma «English» guardado: cada pantalla y estado principal sale en inglés,
// sin una sola cadena en español (ni del catálogo ni con pinta de español), y volver a «Español» las restaura.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { api, onAnalyzeProgress, onFinished, onProgress } from "./api";
import { allText, findSpanishResidue } from "./i18n/guard/residue";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan, type Progress, type Settings } from "./types";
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
    startMerge: vi.fn(),
    openPath: vi.fn(),
    revealPath: vi.fn(),
    thumbnail: vi.fn(),
    documentDetails: vi.fn(),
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
  destroyWindow: vi.fn(),
}));
// NumberFlow es un elemento personalizado con animaciones que jsdom no implementa: aquí basta con su valor.
vi.mock("@number-flow/react", () => ({ default: ({ value, suffix = "" }: { value: number; suffix?: string }) => <span>{`${value}${suffix}`}</span> }));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));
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
let emitProgress: (p: Progress) => void;

/** Nombres de archivo de los datos de la prueba: datos del usuario, no texto de la interfaz. */
const DATA_NAMES = [/\.pdf/i, /^C:\//, /Lote_\d+/, /^Reporte_/];

const store = (s: Partial<Settings>) =>
  mocked.loadStore.mockImplementation(async (name: string) => (name === "settings" ? { ...DEFAULT_SETTINGS, onboarded: true, language: "en", destination: "C:/out", ...s } : null) as never);

const doc = (name: string, status: DocInfo["status"] = "ok", pages: number | null = 10): DocInfo => ({ path: `C:/in/${name}`, name, size: 150_000, pages: status === "ok" ? pages : null, status, modified: 1_700_000_000 });
const DOCS = [doc("a.pdf"), doc("b.pdf"), doc("c.pdf", "needsPassword"), doc("d.pdf", "corrupt"), doc("e.pdf", "cloudOnly"), doc("f.pdf", "zeroPages")];
const planOf = (docs: DocInfo[]): OrderedPlan => ({
  docs,
  plan: {
    lots: [{ n: 1, docs: [0, 1], pages: 20, estBytes: 300_000, exceeds: false }],
    pending: [2, 3, 4, 5],
    stats: { lots: 1, pages: 20, fill: 0.5, estBytes: 300_000, low: 1, exceeds: 0 },
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  mocked.saveStore.mockResolvedValue(undefined);
  mocked.checkTemplate.mockResolvedValue(undefined);
  mocked.startMerge.mockResolvedValue(undefined);
  mocked.findDuplicates.mockResolvedValue([]);
  mocked.expandPaths.mockImplementation(async (p) => p);
  mocked.analyzePdfs.mockImplementation(async (paths) => DOCS.filter((d) => paths.includes(d.path)));
  mocked.planLots.mockImplementation(async (docs) => planOf(docs));
  mocked.thumbnail.mockResolvedValue(new Uint8Array([1]).buffer as never);
  (Element.prototype as unknown as { animate: () => unknown }).animate = () => ({ cancel: () => undefined, finished: Promise.resolve(), onfinish: null });
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => undefined;
  vi.mocked(onProgress).mockImplementation(async (cb) => {
    emitProgress = cb;
    return () => undefined;
  });
  vi.mocked(onFinished).mockImplementation(async (cb) => {
    emitFinished = cb;
    return () => undefined;
  });
  vi.mocked(onAnalyzeProgress).mockResolvedValue(() => undefined);
});
afterEach(cleanup);

const renderApp = () =>
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
/** Todo el cuerpo (incluidos portales: menús, diálogos, avisos) sin español residual. */
const expectEnglish = (label: string) => {
  const residue = findSpanishResidue(document.body, DATA_NAMES);
  expect(residue, `${label}: español residual`).toEqual([]);
};

async function loadDocs() {
  await screen.findByRole("heading", { name: "New batch" });
  await waitFor(() => expect(dnd.handler).not.toBeNull());
  act(() => dnd.handler!({ payload: { type: "drop", paths: DOCS.map((d) => d.path) } }));
  await screen.findByRole("button", { name: /^Merge/ }, { timeout: 5000 });
  await waitFor(() => expect((screen.getByRole("button", { name: /^Merge/ }) as HTMLButtonElement).disabled).toBe(false));
}

describe("la aplicación completa en inglés", () => {
  it("la pantalla de lotes vacía y las demás vistas salen en inglés desde el primer pintado", async () => {
    store({});
    const user = userEvent.setup();
    renderApp();
    expect(await screen.findByRole("heading", { name: "New batch" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect(allText(document.body)).toContain("Drag your PDFs or a folder here");
    expectEnglish("lotes vacío");
    for (const [key, heading] of [
      ["2", "Help"],
      ["3", "Profiles"],
      ["4", "History"],
      ["5", "Settings"],
    ] as const) {
      await user.keyboard(`{Control>}${key}{/Control}`);
      expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
      expectEnglish(`vista ${heading}`);
    }
    await user.keyboard("{Control>}1{/Control}");
    await screen.findByRole("heading", { name: "New batch" });
  });

  it("con documentos de todos los estados, la lista, las reglas, los pendientes y el menú contextual están en inglés", async () => {
    store({});
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    expectEnglish("lista con documentos");
    const text = allText(document.body);
    for (const phrase of ["Merge 1 batch", "Protected", "Select all", "Export plan"]) expect(text, phrase).toContain(phrase);
    // Rejilla de miniaturas.
    await user.click(screen.getByRole("radio", { name: "Thumbnails" }));
    await waitFor(() => expect(document.querySelector("[data-grid], [data-slot=grid], [role=grid], [data-row]")).not.toBeNull());
    expectEnglish("miniaturas");
    await user.click(screen.getByRole("radio", { name: "List" }));
    // Menú contextual de una fila.
    const row = document.querySelector("[data-row]") as HTMLElement;
    fireEvent.contextMenu(row);
    await screen.findByRole("menu");
    expectEnglish("menú contextual");
    await user.keyboard("{Escape}");
    // Visor de un documento (detalles).
    mocked.documentDetails.mockResolvedValue({ pages: 10, pageWidthPt: 595, pageHeightPt: 842, pageFormat: "A4", pdfVersion: "1.7", encrypted: false, encryption: null, locked: false, problem: null, size: 150_000, modified: 1_700_000_000, title: null, author: null });
    expectEnglish("tras cerrar el menú");
  });

  it("uniendo, resultado con avisos y lote fallido salen en inglés, y se traduce el error del motor por su código", async () => {
    store({});
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.click(screen.getByRole("button", { name: /^Merge/ }));
    act(() =>
      emitProgress({ phase: "merge", lot: 1, lotsTotal: 2, pdfsDone: 1, pagesDone: 10, lotsSealed: 0, pct: 0.3, outcomes: [{ n: 1, status: "sealed" }] }),
    );
    await waitFor(() => expect(allText(document.body)).toMatch(/Merging|Pause|Cancel/));
    expectEnglish("uniendo");
    const done: Finished = {
      results: [
        { n: 1, file: "C:/out/Lote_001.pdf", pages: 20, bytes: 300_000, status: "sealed", error: null, warning: "texto antiguo", warningMsgs: [{ code: "engine.merge.noBookmarks", params: { detail: "x" } }], docs: [] },
        { n: 2, file: null, pages: 0, bytes: 0, status: "failed", error: "texto en español guardado", errorMsg: { code: "engine.merge.pageMismatch", params: { expected: "3", written: "2" } }, docs: [] },
      ],
      cancelled: false,
      error: null,
      reports: { dir: "C:/out", files: [{ kind: "report", path: "C:/out/Reporte_1.csv" }], errors: [] },
    };
    act(() => emitFinished(done));
    await waitFor(() => expect(allText(document.body)).toMatch(/warning|failed|Merge finished/i));
    expectEnglish("resultado");
    const shown = allText(document.body);
    if (process.env.DUMP_EN) console.log(shown);
    expect(shown).not.toContain("texto en español guardado");
    expect(shown).not.toContain("texto antiguo");
    // El historial guarda la ejecución y se lee en inglés.
    await user.keyboard("{Control>}4{/Control}");
    await screen.findByRole("heading", { level: 1, name: "History" });
    expectEnglish("historial con una ejecución");
  });

  it("cambiar a «Español» en caliente restaura la interfaz sin perder el lote", async () => {
    store({});
    const user = userEvent.setup();
    renderApp();
    await loadDocs();
    await user.keyboard("{Control>}5{/Control}");
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await user.click(screen.getByRole("combobox", { name: "App language" }));
    await user.click(await screen.findByRole("option", { name: "Español" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Ajustes" })).toBeTruthy();
    await user.keyboard("{Control>}1{/Control}");
    expect(await screen.findByRole("button", { name: /^Unir/ })).toBeTruthy();
    expect(within(document.body).queryByRole("button", { name: /^Merge/ })).toBeNull();
  });
});
