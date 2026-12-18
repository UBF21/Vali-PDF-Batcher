// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, onAnalyzeProgress, onFinished, onProgress, pickSavePath } from "./api";
import { BatchView } from "./BatchView";
import { useDupePanel } from "./duplicates/useDupePanel";
import { useBatch } from "./hooks";
import { resetThumbService } from "./thumbs";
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
    revealPath: vi.fn(),
    thumbnail: vi.fn(),
    documentDetails: vi.fn(),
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

// NumberFlow anima en un elemento propio que jsdom no completa: se sustituye por el número en texto (como en i18nAppEn.spec).
vi.mock("@number-flow/react", () => ({ default: ({ value, suffix = "" }: { value: number; suffix?: string }) => <span>{`${value}${suffix}`}</span> }));
// Una unión completa pasa por el cierre (≈ 1,7 s: `useRunClosing`) antes del resultado: las esperas de este archivo lo cubren.
configure({ asyncUtilTimeout: 3000 });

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
  mocked.thumbnail.mockImplementation(async () => new Uint8Array([1]).buffer);
  URL.createObjectURL = () => "blob:vista";
  URL.revokeObjectURL = () => undefined;
  resetThumbService();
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
    // Unión completa: primero el cierre en el mismo panel (verificaciones hechas, luego la celebración) y después el resultado.
    expect(screen.getByRole("list", { name: "Guardando resultados" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nuevo lote" })).toBeNull();
    expect(await screen.findByTestId("run-done", {}, { timeout: 2000 })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Nuevo lote" }, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.queryByTestId("run-panel")).toBeNull();
  });
  it("una unión cancelada va directa al resultado, sin cierre", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await screen.findByText("Uniendo los lotes");
    act(() => emitFinished({ results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 1, status: "sealed", error: null }], cancelled: true, error: null }));
    expect(screen.queryByTestId("run-panel")).toBeNull();
    expect(screen.getByRole("button", { name: "Nuevo lote" })).toBeTruthy();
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
describe("BatchView · originales y marcadores", () => {
  const Harness3 = ({ s }: { s: Settings }) => {
    const batch = useBatch(s);
    return <BatchView batch={batch} settings={s} onSettings={() => undefined} />;
  };
  const startWith = async (s: Settings) => {
    render(<Harness3 s={s} />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await screen.findByText("Uniendo los lotes");
  };
  it("la unión se pide con la opción de originales y los marcadores elegidos", async () => {
    await startWith({ ...settings, originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
    expect(mocked.startMerge.mock.calls[0][0]).toMatchObject({ originals: "move", originalsDir: "D:/Procesados", bookmarks: false });
  });
  it("el resultado muestra los originales movidos y la carpeta", async () => {
    await startWith({ ...settings, originals: "move" });
    const docs = [{ name: "a.pdf", path: "C:/in/a.pdf", pages: 10, startPage: 1, endPage: 10, size: 100, original: { target: "C:/out/Procesados/a.pdf", error: null } }];
    act(() =>
      emitFinished({
        results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 1, status: "sealed", error: null, docs }],
        cancelled: false,
        error: null,
        originals: { mode: "move", dir: "C:/out/Procesados" },
      }),
    );
    expect(await screen.findByText("1 original movido a C:/out/Procesados")).toBeTruthy();
  });
  it("cancelar con «mover» elegido avisa de que no se tocó ningún original", async () => {
    await startWith({ ...settings, originals: "move" });
    act(() => emitFinished({ results: [], cancelled: true, error: null }));
    expect(await screen.findByText("Los originales no se tocaron.")).toBeTruthy();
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
  it("«Revisar…» abre el panel; elegir y confirmar quita lo elegido y Ctrl+Z lo devuelve a su sitio", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    function WithPanel() {
      const batch = useBatch({ ...settings, checkDuplicates: true });
      const dupes = useDupePanel();
      return <BatchView batch={batch} settings={{ ...settings, checkDuplicates: true }} onSettings={() => undefined} dupes={dupes} />;
    }
    render(<WithPanel />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Revisar…" }));
    const dialog = await screen.findByRole("dialog", { name: "Revisar duplicados" });
    // Se conserva el segundo: en el grupo marco b.pdf.
    await userEvent.click(within(dialog).getAllByRole("radio").find((r) => (r.getAttribute("aria-label") ?? "").startsWith("b.pdf"))!);
    await userEvent.click(within(dialog).getByRole("button", { name: "Quitar 1 duplicado" }));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
    expect(screen.getByText("b.pdf")).toBeTruthy();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(await screen.findByText("a.pdf")).toBeTruthy();
    const rows = Array.from(document.querySelectorAll("[data-row]")).map((r) => r.getAttribute("data-path"));
    expect(rows).toEqual(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
  });
  it("la marca «Duplicado» es un botón que abre el panel en su grupo", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    function WithPanel() {
      const batch = useBatch({ ...settings, checkDuplicates: true });
      const dupes = useDupePanel();
      return <BatchView batch={batch} settings={{ ...settings, checkDuplicates: true }} onSettings={() => undefined} dupes={dupes} />;
    }
    render(<WithPanel />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Ver duplicados de b.pdf" }));
    expect(await screen.findByRole("dialog", { name: "Revisar duplicados" })).toBeTruthy();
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

describe("BatchView: contraseñas", () => {
  const enc = (name: string, status: DocInfo["status"] = "needsPassword"): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: null, status, modified: 0 });
  const planSplit = async (docs: DocInfo[]): Promise<OrderedPlan> => {
    const ok = docs.map((d, i) => (d.status === "ok" ? i : -1)).filter((i) => i >= 0);
    return {
      docs,
      plan: {
        lots: ok.length ? [{ n: 1, docs: ok, pages: ok.length * 10, estBytes: 100, exceeds: false }] : [],
        pending: docs.map((d, i) => (d.status === "ok" ? -1 : i)).filter((i) => i >= 0),
        stats: { lots: ok.length ? 1 : 0, pages: ok.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    };
  };
  beforeEach(() => {
    mocked.planLots.mockImplementation((d) => planSplit(d));
    mocked.analyzePdfs.mockImplementation(async (paths, pw) =>
      paths.map((p) => {
        const name = p.split("/").pop()!;
        if (name === "a.pdf") return doc(name);
        const given = pw[p];
        if (given === undefined) return enc(name);
        return given === "clave-x" ? doc(name) : enc(name, "wrongPassword");
      }),
    );
  });

  it("desbloquear una fila: error si es mala, y al acertar pasa al plan con el aviso «sin contraseña»", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/c.pdf");
    const field = await screen.findByLabelText("Contraseña de c.pdf");
    expect(screen.queryByText("Los lotes se guardarán sin contraseña.")).toBeNull();
    await userEvent.type(field, "mala{Enter}");
    expect((await screen.findByRole("alert")).textContent).toContain("Contraseña incorrecta");
    await userEvent.clear(screen.getByLabelText("Contraseña de c.pdf"));
    await userEvent.type(screen.getByLabelText("Contraseña de c.pdf"), "clave-x");
    await userEvent.click(screen.getByRole("button", { name: "Probar c.pdf" }));
    await waitFor(() => expect(screen.queryByLabelText("Contraseña de c.pdf")).toBeNull());
    expect(screen.getByText("Los lotes se guardarán sin contraseña.")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(screen.getByRole("button", { name: /Unir/ }));
    const req = mocked.startMerge.mock.calls[0][0];
    expect(req.lots[0].inputs.map((i) => i.password)).toEqual([null, "clave-x"]);
  });

  it("contraseña común + «Aplicar a todos» desbloquea los que la aceptan", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/c.pdf", "C:/in/d.pdf");
    const common = await screen.findByLabelText("Contraseña común");
    expect((common as HTMLInputElement).type).toBe("password");
    expect((common as HTMLInputElement).value).toBe("");
    await userEvent.type(common, "clave-x");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar a todos" }));
    await waitFor(() => expect(screen.queryByLabelText("Contraseña de c.pdf")).toBeNull());
    expect(screen.queryByLabelText("Contraseña de d.pdf")).toBeNull();
    expect(screen.queryByLabelText("Contraseña común")).toBeNull();
  });

  it("sin cifrados no aparece la contraseña común ni el aviso", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await screen.findByText("a.pdf");
    expect(screen.queryByLabelText("Contraseña común")).toBeNull();
    expect(screen.queryByText("Los lotes se guardarán sin contraseña.")).toBeNull();
  });

  it("se puede unir con pendientes cifrados sin resolver", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/c.pdf");
    await screen.findByLabelText("Contraseña de c.pdf");
    const unir = screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement;
    await waitFor(() => expect(unir.disabled).toBe(false));
  });
});

describe("BatchView · ancho estable entre fases", () => {
  const layout = () => screen.getByTestId("batch-layout");
  const rules = () => screen.getByRole("complementary", { name: "Reglas" });

  it("vacío y con archivos muestran barra de destino y reglas; uniendo y con resultado, solo el resultado, con el mismo contenedor", async () => {
    render(<Harness />);
    const empty = layout().className;
    expect(rules()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar u ocultar las reglas" })).toBeTruthy();

    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    expect(layout().className).toBe(empty);
    expect(rules()).toBeTruthy();

    await userEvent.click(unir);
    await screen.findByRole("button", { name: "Cancelar" });
    expect(layout().className).toBe(empty);
    expect(screen.queryByRole("complementary", { name: "Reglas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mostrar u ocultar las reglas" })).toBeNull();

    act(() => emitFinished({ results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 1, status: "sealed", error: null }], cancelled: false, error: null }));
    await screen.findByRole("heading", { name: "Todo unido correctamente" });
    expect(layout().className).toBe(empty);
    expect(screen.queryByRole("complementary", { name: "Reglas" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Guardar en|Elegir carpeta/ })).toBeNull();
  });

  it("la barra de destino muestra la ruta una sola vez", () => {
    render(<Harness />);
    const bar = screen.getByRole("button", { name: new RegExp("C:/out") });
    expect(bar.textContent).toContain("C:/out");
    expect(bar.textContent?.split("C:/out").length).toBe(2);
  });

  it("el contenedor ocupa todo el ancho disponible: con mx-auto sin w-full su ancho dependería del contenido", () => {
    render(<Harness />);
    expect(layout().parentElement?.className).toContain("w-full");
  });

  it("mientras se une, las reglas dejan de mostrarse (no se pueden editar)", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    const unir = await screen.findByRole("button", { name: /Unir/ });
    await waitFor(() => expect((unir as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(unir);
    await screen.findByRole("button", { name: "Cancelar" });
    expect(screen.queryByLabelText(/páginas por lote/)).toBeNull();
  });
});

describe("BatchView: acciones de lista", () => {
  beforeEach(() => {
    vi.mocked(api.revealPath).mockResolvedValue(undefined);
  });
  const three = async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf");
    await screen.findByText("c.pdf");
  };
  it("sin selección no hay barra de selección, pero «Quitar todo» está disponible", async () => {
    await three();
    expect(screen.queryByRole("button", { name: "Quitar seleccionados" })).toBeNull();
    expect(screen.getByRole("button", { name: "Quitar todo" })).toBeTruthy();
  });
  it("marcar casillas muestra «N seleccionados» y «Quitar seleccionados» quita solo esas filas", async () => {
    await three();
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }));
    expect(screen.getByText("1 seleccionado")).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar c.pdf" }));
    expect(screen.getByText("2 seleccionados")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Quitar seleccionados" }));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
    expect(screen.queryByText("c.pdf")).toBeNull();
    expect(screen.getByText("b.pdf")).toBeTruthy();
    expect(screen.queryByText(/seleccionado/)).toBeNull();
  });
  it("quitar una fila seleccionada con su papelera la saca también de la selección", async () => {
    await three();
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: "Quitar a.pdf" }));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
    expect(screen.queryByText(/seleccionado/)).toBeNull();
  });
  it("«Seleccionar todo» marca todas las filas y se puede quitar la selección completa", async () => {
    await three();
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todo" }));
    expect(screen.getByText("3 seleccionados")).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todo" }));
    expect(screen.queryByText(/seleccionado/)).toBeNull();
  });
  it("«Quitar todo» vacía la lista y vuelve a la zona de soltar", async () => {
    await three();
    await userEvent.click(screen.getByRole("button", { name: "Quitar todo" }));
    expect(await screen.findByText("Arrastra tus PDFs o una carpeta")).toBeTruthy();
  });
  it("«Abrir ubicación» llama a revealPath con la ruta de esa fila", async () => {
    await three();
    await userEvent.click(screen.getByRole("button", { name: "Abrir ubicación de b.pdf" }));
    expect(api.revealPath).toHaveBeenCalledWith("C:/in/b.pdf");
  });
  it("si abrir la ubicación falla, lo dice", async () => {
    vi.mocked(api.revealPath).mockRejectedValue("El archivo ya no existe");
    await three();
    await userEvent.click(screen.getByRole("button", { name: "Abrir ubicación de b.pdf" }));
    expect(await screen.findByText("No se pudo abrir la ubicación: El archivo ya no existe")).toBeTruthy();
  });
});

describe("BatchView: resultado con pendientes y reintento", () => {
  const enc = (name: string, status: DocInfo["status"] = "needsPassword"): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: null, status, modified: 0 });
  const split = async (docs: DocInfo[]): Promise<OrderedPlan> => {
    const ok = docs.map((d, i) => (d.status === "ok" ? i : -1)).filter((i) => i >= 0);
    return {
      docs,
      plan: {
        lots: ok.length ? [{ n: 1, docs: ok, pages: ok.length * 10, estBytes: 100, exceeds: false }] : [],
        pending: docs.map((d, i) => (d.status === "ok" ? -1 : i)).filter((i) => i >= 0),
        stats: { lots: ok.length ? 1 : 0, pages: ok.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    };
  };
  beforeEach(() => {
    mocked.planLots.mockImplementation((d) => split(d));
    mocked.analyzePdfs.mockImplementation(async (paths, pw) =>
      paths.map((p) => {
        const name = p.split("/").pop()!;
        if (name === "clave.pdf") return pw[p] === "clave-x" ? doc(name) : enc(name);
        if (name === "roto.pdf") return enc(name, "corrupt");
        return doc(name);
      }),
    );
  });
  const sealed: Finished = { results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 9, status: "sealed", error: null }], cancelled: false, error: null };

  it("unir con pendientes fuera: avisos, lista de cuáles y por qué; reintentar los trae de vuelta a la revisión", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/clave.pdf", "C:/in/roto.pdf");
    await screen.findByLabelText("Contraseña de clave.pdf");
    await waitFor(() => expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(screen.getByRole("button", { name: /Unir/ }));
    act(() => emitFinished(sealed));
    expect(await screen.findByRole("heading", { name: "Unión terminada con avisos" })).toBeTruthy();
    const list = screen.getByRole("list", { name: "Pendientes que quedaron fuera" });
    expect(list.textContent).toContain("clave.pdf");
    expect(list.textContent).toContain("Protegido");
    expect(list.textContent).toContain("roto.pdf");
    expect(list.textContent).toContain("Dañado");
    await userEvent.click(screen.getByRole("button", { name: "Reintentar pendientes" }));
    expect(await screen.findByLabelText("Contraseña de clave.pdf")).toBeTruthy();
    expect(screen.getByText("roto.pdf")).toBeTruthy();
    expect(screen.queryByText("a.pdf")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Unión terminada con avisos" })).toBeNull();
  });
  it("en la revisión, los pendientes salen arriba (antes del primer lote) y conservan contraseña por fila y común", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/clave.pdf", "C:/in/roto.pdf");
    await screen.findByLabelText("Contraseña de clave.pdf");
    const items = Array.from(screen.getByRole("list", { name: "Documentos por lote" }).children).map((li) => li.textContent ?? "");
    expect(items[0]).toContain("Pendientes");
    expect(items.findIndex((t) => t.includes("clave.pdf"))).toBeLessThan(items.findIndex((t) => t.includes("Lote 1")));
    expect(items.findIndex((t) => t.includes("a.pdf"))).toBeGreaterThan(items.findIndex((t) => t.includes("Lote 1")));
    expect(screen.getByLabelText("Contraseña común")).toBeTruthy();
  });
  it("sin pendientes sigue diciendo «Todo unido correctamente»", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await waitFor(() => expect((screen.getByRole("button", { name: /Unir/ }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(screen.getByRole("button", { name: /Unir/ }));
    act(() => emitFinished(sealed));
    expect(await screen.findByRole("heading", { name: "Todo unido correctamente" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reintentar pendientes" })).toBeNull();
  });
});

describe("BatchView: vistas Lista y Miniaturas (spec §5.15)", () => {
  const onSettings = vi.fn();
  function ViewHarness({ view = "list" }: { view?: Settings["view"] }) {
    const [s, setS] = useState<Settings>({ ...settings, view });
    const batch = useBatch(s);
    return <BatchView batch={batch} settings={s} onSettings={(n) => (onSettings(n), setS(n))} />;
  }
  const three = async (view: Settings["view"] = "list") => {
    render(<ViewHarness view={view} />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf");
    await screen.findByText("c.pdf");
  };
  const radio = (name: string) => screen.getByRole("radio", { name });

  it("sin documentos no hay conmutador; con documentos aparece junto a la selección, con «Lista» activa", async () => {
    render(<ViewHarness />);
    expect(screen.queryByRole("radiogroup", { name: "Vista" })).toBeNull();
    await drop("C:/in/a.pdf");
    await screen.findByText("a.pdf");
    expect(screen.getByRole("radiogroup", { name: "Vista" })).toBeTruthy();
    expect(radio("Lista").getAttribute("aria-checked")).toBe("true");
    expect(radio("Miniaturas").getAttribute("aria-checked")).toBe("false");
  });

  it("«Miniaturas» cambia a la rejilla sobre los mismos datos y guarda la preferencia en los ajustes", async () => {
    await three();
    expect(screen.getByRole("list", { name: "Documentos por lote" })).toBeTruthy();
    await userEvent.click(radio("Miniaturas"));
    expect(onSettings).toHaveBeenLastCalledWith(expect.objectContaining({ view: "thumbs" }));
    expect(screen.queryByRole("list", { name: "Documentos por lote" })).toBeNull();
    expect(screen.getByTestId("lot-grid")).toBeTruthy();
    for (const n of ["a.pdf", "b.pdf", "c.pdf"]) expect(screen.getByText(n)).toBeTruthy();
    expect(radio("Miniaturas").getAttribute("aria-checked")).toBe("true");
    await userEvent.click(radio("Lista"));
    expect(onSettings).toHaveBeenLastCalledWith(expect.objectContaining({ view: "list" }));
    expect(screen.getByRole("list", { name: "Documentos por lote" })).toBeTruthy();
  });

  it("pulsar la vista ya activa no hace nada (no se queda sin vista)", async () => {
    await three();
    onSettings.mockClear();
    await userEvent.click(radio("Lista"));
    expect(onSettings).not.toHaveBeenCalled();
    expect(radio("Lista").getAttribute("aria-checked")).toBe("true");
  });

  it("arranca en la vista guardada", async () => {
    await three("thumbs");
    expect(screen.getByTestId("lot-grid")).toBeTruthy();
    expect(radio("Miniaturas").getAttribute("aria-checked")).toBe("true");
  });

  it("la selección y las acciones son las mismas en las dos vistas", async () => {
    await three("thumbs");
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }));
    expect(screen.getByText("1 seleccionado")).toBeTruthy();
    await userEvent.click(radio("Lista"));
    expect(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(radio("Miniaturas"));
    vi.mocked(api.revealPath).mockResolvedValue(undefined);
    await userEvent.click(screen.getByRole("button", { name: "Abrir ubicación de b.pdf" }));
    expect(api.revealPath).toHaveBeenCalledWith("C:/in/b.pdf");
    await userEvent.click(screen.getByRole("button", { name: "Quitar seleccionados" }));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Quitar b.pdf" }));
    await waitFor(() => expect(screen.queryByText("b.pdf")).toBeNull());
  });

  it("la miniatura ampliada se abre con clic, Esc la cierra y el foco vuelve a su botón", async () => {
    await three();
    const trigger = screen.getByRole("button", { name: "Ampliar miniatura de b.pdf" });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "b.pdf" });
    expect(await within(dialog).findByRole("img", { name: "Página 1 de b.pdf" })).toBeTruthy();
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByRole("dialog", { name: "c.pdf" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ampliar miniatura de c.pdf" })));
  });

  it("«Detalles» de una tarjeta abre la ampliada con el panel de metadatos", async () => {
    mocked.documentDetails.mockResolvedValue({
      pages: 10, pageWidthPt: 595, pageHeightPt: 842, pageFormat: "A4", pdfVersion: "1.7", encrypted: false, encryption: null, locked: false, problem: null, size: 100, modified: 1_700_000_000,
    });
    await three("thumbs");
    await userEvent.click(screen.getByRole("button", { name: "Detalles de a.pdf" }));
    const panel = await screen.findByRole("region", { name: "Detalles de a.pdf" });
    expect(await within(panel).findByText("595 × 842 pt (A4)")).toBeTruthy();
    expect(within(panel).getByText("1.7")).toBeTruthy();
    expect(mocked.documentDetails).toHaveBeenCalledWith("C:/in/a.pdf", undefined);
  });

  it("las miniaturas se piden por documento visible y un cifrado desbloqueado la pide con su contraseña", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths, pw) =>
      paths.map((p) => {
        const name = p.split("/").pop()!;
        if (name === "c.pdf" && pw[p] !== "clave-x") return { path: p, name, size: 100, pages: null, status: "needsPassword" as const, modified: 0 };
        return doc(name);
      }),
    );
    mocked.planLots.mockImplementation(async (docs) => ({
      docs,
      plan: {
        lots: [{ n: 1, docs: docs.flatMap((d, i) => (d.status === "ok" ? [i] : [])), pages: 20, estBytes: 100, exceeds: false }],
        pending: docs.flatMap((d, i) => (d.status === "ok" ? [] : [i])),
        stats: { lots: 1, pages: 20, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    }));
    render(<ViewHarness view="thumbs" />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf");
    await screen.findByLabelText("Contraseña de c.pdf");
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(2));
    expect(mocked.thumbnail.mock.calls.map((c) => c[0]).sort()).toEqual(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await userEvent.type(screen.getByLabelText("Contraseña de c.pdf"), "clave-x");
    await userEvent.click(screen.getByRole("button", { name: "Probar c.pdf" }));
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/c.pdf", 240, "clave-x"));
  });
});

describe("BatchView: plan exportable y archivos solo en la nube (lote F)", () => {
  it("«Exportar plan» guarda el CSV del plan con el diálogo de guardar y avisa dónde", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/Plan.csv");
    mocked.exportText.mockResolvedValue(undefined);
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/b.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Exportar plan" }));
    await waitFor(() => expect(mocked.exportText).toHaveBeenCalled());
    const [path, csv] = mocked.exportText.mock.calls[0];
    expect(path).toBe("C:/out/Plan.csv");
    expect(csv).toContain('"a.pdf"');
    expect(csv).toContain('"b.pdf"');
    expect(csv).toContain("Listo para unir");
    expect((await screen.findByTestId("plan-note")).textContent).toContain("C:/out/Plan.csv");
  });

  it("si se cancela el diálogo no se escribe nada ni se avisa", async () => {
    vi.mocked(pickSavePath).mockResolvedValue(null);
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Exportar plan" }));
    await waitFor(() => expect(pickSavePath).toHaveBeenCalled());
    expect(mocked.exportText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("plan-note")).toBeNull();
  });

  it("un fallo al escribir el plan se muestra", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("C:/out/Plan.csv");
    mocked.exportText.mockRejectedValue(new Error("Error: sin permiso"));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await userEvent.click(await screen.findByRole("button", { name: "Exportar plan" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo guardar el plan");
  });

  it("un documento solo en la nube se avisa antes de unir y queda como pendiente", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths) =>
      paths.map((p) => ({ ...doc(p.split("/").pop()!), ...(p.endsWith("nube.pdf") ? { status: "cloudOnly" as const, pages: null } : {}) })),
    );
    mocked.planLots.mockImplementation(async (docs) => {
      const ok = docs.map((d, i) => (d.status === "ok" ? i : -1)).filter((i) => i >= 0);
      return {
        docs,
        plan: {
          lots: [{ n: 1, docs: ok, pages: ok.length * 10, estBytes: 100, exceeds: false }],
          pending: docs.map((d, i) => (d.status === "ok" ? -1 : i)).filter((i) => i >= 0),
          stats: { lots: 1, pages: ok.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
        },
      };
    });
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/nube.pdf");
    const note = await screen.findByTestId("cloud-notice");
    expect(note.textContent).toContain("1 documento está solo en la nube (OneDrive) y no se unirá");
    expect(screen.getByText(/Solo en la nube · no se unirá/)).toBeTruthy();
  });

  it("un documento enorme muestra el aviso de tiempo estimado antes de unir, junto a los demás avisos del plan", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => ({ ...doc(p.split("/").pop()!), ...(p.endsWith("enorme.pdf") ? { pages: 3000 } : {}) })));
    mocked.planLots.mockImplementation(async (docs) => ({
      docs,
      plan: {
        lots: [{ n: 1, docs: docs.map((_, i) => i), pages: 3010, estBytes: 100, exceeds: true }],
        pending: [],
        stats: { lots: 1, pages: 3010, fill: 1, estBytes: 100, low: 0, exceeds: 1, estSeconds: 2 },
      },
    }));
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await screen.findByRole("button", { name: "Exportar plan" });
    expect(screen.queryByTestId("time-notice")).toBeNull();
    await drop("C:/in/enorme.pdf");
    const note = await screen.findByTestId("time-notice");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toBe("1 documento enorme (más de 500 páginas o 500 MB): unir puede tardar unos 00:02 (min:s, estimación).");
    expect(note.closest('[data-testid="plan-notes"]')).toBeTruthy();
  });

  it("un documento en uso por otro programa se avisa, queda pendiente y «Reintentar lectura» lo vuelve a leer", async () => {
    let reads = 0;
    mocked.analyzePdfs.mockImplementation(async (paths) =>
      paths.map((p) => ({ ...doc(p.split("/").pop()!), ...(p.endsWith("uso.pdf") && reads++ === 0 ? { status: "inUse" as const, pages: null } : {}) })),
    );
    mocked.planLots.mockImplementation(async (docs) => {
      const ok = docs.map((d, i) => (d.status === "ok" ? i : -1)).filter((i) => i >= 0);
      return {
        docs,
        plan: {
          lots: [{ n: 1, docs: ok, pages: ok.length * 10, estBytes: 100, exceeds: false }],
          pending: docs.map((d, i) => (d.status === "ok" ? -1 : i)).filter((i) => i >= 0),
          stats: { lots: 1, pages: ok.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
        },
      };
    });
    render(<Harness />);
    await drop("C:/in/a.pdf", "C:/in/uso.pdf");
    const note = await screen.findByTestId("inuse-notice");
    expect(note.textContent).toContain("1 documento lo tiene abierto otro programa y no se unirá");
    expect(screen.getByText(/En uso · no se unirá/)).toBeTruthy();
    await userEvent.click(within(note).getByRole("button", { name: "Reintentar lectura" }));
    await waitFor(() => expect(screen.queryByTestId("inuse-notice")).toBeNull());
    expect(screen.queryByText(/En uso · no se unirá/)).toBeNull();
  });
});

describe("BatchView · ventana muy baja", () => {
  it("la vista entera desplaza y el área central y el pie no se encogen hasta recortar la franja del gráfico", async () => {
    render(<Harness />);
    await drop("C:/in/a.pdf");
    await screen.findByTestId("plan-chart");
    expect(screen.getByTestId("batch-root").className).toMatch(/overflow-y-auto/);
    expect(screen.getByTestId("batch-layout").className).toMatch(/min-h-56/);
    expect(screen.getByTestId("batch-layout").className).toMatch(/shrink-0/);
    expect(screen.getByRole("contentinfo").className).toMatch(/sticky/);
  });
});
