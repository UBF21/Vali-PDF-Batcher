// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, onAnalyzeProgress, onFinished, onProgress } from "./api";
import { BatchView } from "./BatchView";
import { useBatch } from "./hooks";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan, type Settings } from "./types";

vi.mock("./api", () => ({
  api: {
    expandPaths: vi.fn(),
    analyzePdfs: vi.fn(),
    planLots: vi.fn(),
    startMerge: vi.fn(),
    cancelMerge: vi.fn(),
    checkTemplate: vi.fn(),
    exportText: vi.fn(),
    openPath: vi.fn(),
    pauseMerge: vi.fn(),
    findDuplicates: vi.fn(),
  },
  onProgress: vi.fn(),
  onFinished: vi.fn(),
  onAnalyzeProgress: vi.fn(),
  pickPdfs: vi.fn(),
  pickSavePath: vi.fn(),
}));

type DragEvent = { payload: { type: "enter" | "over" | "leave" | "drop"; paths: string[] } };
let drag: (e: DragEvent) => void;
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (cb: (e: DragEvent) => void) => {
      drag = cb;
      return () => undefined;
    },
  }),
}));

const mocked = vi.mocked(api);
const settings: Settings = { ...DEFAULT_SETTINGS, destination: "C:/out" };
const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: 10, status: "ok", modified: 0 });
const orderedOf = (docs: DocInfo[]): OrderedPlan => ({
  docs,
  plan: {
    lots: [{ n: 1, docs: docs.map((_, i) => i), pages: docs.length * 10, estBytes: 100, exceeds: false }],
    pending: [],
    stats: { lots: 1, pages: docs.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
  },
});
let emitFinished: (f: Finished) => void;
let emitAnalyze: (p: { done: number; total: number }) => void;

function Harness() {
  const batch = useBatch(settings);
  return <BatchView batch={batch} settings={settings} onSettings={() => undefined} />;
}
const drop = (...paths: string[]) => act(async () => drag({ payload: { type: "drop", paths } }));

beforeEach(() => {
  vi.resetAllMocks();
  mocked.expandPaths.mockImplementation(async (p) => p);
  mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => doc(p.split("/").pop()!)));
  mocked.planLots.mockImplementation(async (docs) => orderedOf(docs));
  mocked.startMerge.mockResolvedValue(undefined);
  mocked.cancelMerge.mockResolvedValue(undefined);
  mocked.checkTemplate.mockResolvedValue(undefined);
  vi.mocked(onProgress).mockResolvedValue(() => undefined);
  mocked.pauseMerge.mockResolvedValue(undefined);
  mocked.findDuplicates.mockResolvedValue([]);
  vi.mocked(onAnalyzeProgress).mockImplementation(async (cb) => {
    emitAnalyze = cb;
    return () => undefined;
  });
  vi.mocked(onFinished).mockImplementation(async (cb) => {
    emitFinished = cb;
    return () => undefined;
  });
});
afterEach(cleanup);

describe("BatchView", () => {
  it("al soltar PDFs los analiza y habilita Unir", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText("a.pdf")).toBeTruthy();
  });
  it("si el análisis falla muestra el motivo y ofrece Reintentar y Quitar todo", async () => {
    mocked.analyzePdfs.mockRejectedValueOnce(new Error("Error: No se pudo abrir a.pdf"));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    expect(await screen.findByText("No se pudo abrir a.pdf")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("a.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
  });
  it("tras un fallo del análisis, Quitar todo vuelve a la zona de soltar", async () => {
    mocked.analyzePdfs.mockRejectedValueOnce("fallo");
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Quitar todo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Quitar todo" })).toBeNull());
    expect(screen.queryByText("fallo")).toBeNull();
  });
  it("con un plan previo y un fallo al añadir, Unir indica el motivo en vez de «Calculando lotes…»", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await waitFor(() => expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(false));
    mocked.analyzePdfs.mockRejectedValueOnce(new Error("disco lleno"));
    await drop("C:/in/b.pdf");
    expect(await screen.findByText("No se pudieron analizar los archivos")).toBeTruthy();
    expect(screen.queryByText("Calculando lotes…")).toBeNull();
    expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("Unir inicia la unión, y merge-finished muestra el resultado", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    expect(await screen.findByText("Uniendo los lotes")).toBeTruthy();
    act(() => emitFinished({ results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 1, status: "sealed", error: null }], cancelled: false, error: null }));
    expect(await screen.findByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
  });
  it("si cancelar falla, el botón se rehabilita y se ve el error", async () => {
    mocked.cancelMerge.mockRejectedValue(new Error("Error: no hay unión en curso"));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await userEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(await screen.findByText("no hay unión en curso")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(false));
  });
  it("quitar un archivo no vuelve a analizar los demás", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    await screen.findByText("b.pdf");
    mocked.analyzePdfs.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Quitar a.pdf" }));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
  });
});
describe("BatchView · avisos y progreso", () => {
  const Harness2 = ({ s }: { s: Settings }) => {
    const batch = useBatch(s);
    return <BatchView batch={batch} settings={s} onSettings={() => undefined} />;
  };
  it("avisa una sola vez de los documentos con restricciones de permisos", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => ({ ...doc(p.split("/").pop()!), readOnly: true })));
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    expect(await screen.findByText("2 documentos con restricciones de permisos se unirán igualmente")).toBeTruthy();
  });
  it("sin documentos de solo lectura no hay aviso", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await screen.findByText("a.pdf");
    expect(screen.queryByText(/restricciones de permisos/)).toBeNull();
  });
  it("muestra «Analizando 3 de 20…» con una barra accesible mientras analiza", async () => {
    let finish!: (d: DocInfo[]) => void;
    mocked.analyzePdfs.mockImplementation(() => new Promise((r) => (finish = r)));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    act(() => emitAnalyze({ done: 3, total: 20 }));
    expect(await screen.findByText("Analizando 3 de 20…")).toBeTruthy();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("15");
    await act(async () => finish([doc("a.pdf")]));
    await screen.findByText("a.pdf");
    expect(screen.queryByText(/Analizando 3 de 20/)).toBeNull();
  });
  it("con duplicados avisa y «Quitar duplicados» los quita; por defecto se conservan", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    render(<Harness2 s={{ ...settings, checkDuplicates: true }} />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    expect(await screen.findByText("1 documento duplicado")).toBeTruthy();
    expect(screen.getByText("b.pdf")).toBeTruthy();
    expect(screen.getAllByText("Duplicado")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Quitar duplicados" }));
    await waitFor(() => expect(screen.queryByText("b.pdf")).toBeNull());
    expect(screen.getByText("a.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Quitar duplicados" })).toBeNull();
  });
  it("si find_duplicates falla se ve el error y Unir sigue disponible", async () => {
    mocked.findDuplicates.mockRejectedValue(new Error("Error: sin acceso"));
    render(<Harness2 s={{ ...settings, checkDuplicates: true }} />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    expect(await screen.findByText("sin acceso")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(false));
  });
  it("durante la unión se puede pausar y reanudar", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await userEvent.click(await screen.findByRole("button", { name: "Pausar" }));
    expect(mocked.pauseMerge).toHaveBeenCalledWith(true);
    await userEvent.click(await screen.findByRole("button", { name: "Reanudar" }));
    expect(mocked.pauseMerge).toHaveBeenLastCalledWith(false);
  });
  it("si la pausa falla se ve el error y el botón sigue en «Pausar»", async () => {
    mocked.pauseMerge.mockRejectedValue(new Error("Error: no hay unión en curso"));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await userEvent.click(await screen.findByRole("button", { name: "Pausar" }));
    expect(await screen.findByText("no hay unión en curso")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pausar" })).toBeTruthy();
  });
});
