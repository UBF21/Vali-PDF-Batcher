// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, onAnalyzeProgress, onFinished, onProgress } from "./api";
import { useBatch } from "./hooks";
import { resetMemoryForTests } from "./memoryStore";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan, type Progress, type Settings } from "./types";

vi.mock("./api", () => ({
  api: {
    expandPaths: vi.fn(),
    analyzePdfs: vi.fn(),
    planLots: vi.fn(),
    startMerge: vi.fn(),
    cancelMerge: vi.fn(),
    checkTemplate: vi.fn(),
    pauseMerge: vi.fn(),
    findDuplicates: vi.fn(),
    listConflicts: vi.fn(),
    estimateSpace: vi.fn(),
    loadStore: vi.fn(),
    saveStore: vi.fn(),
  },
  onProgress: vi.fn(),
  onFinished: vi.fn(),
  onAnalyzeProgress: vi.fn(),
}));

const mocked = vi.mocked(api);
const settings: Settings = { ...DEFAULT_SETTINGS, destination: "C:/out" };

const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: 10, status: "ok", modified: 1700000000 });
const orderedOf = (docs: DocInfo[]): OrderedPlan => ({
  docs,
  plan: {
    lots: [{ n: 1, docs: docs.map((_, i) => i), pages: docs.length * 10, estBytes: 100, exceeds: false }],
    pending: [],
    stats: { lots: 1, pages: docs.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
  },
});
const progress: Progress = { phase: "merge", lot: 1, lotsTotal: 1, pdfsDone: 1, pagesDone: 10, lotsSealed: 0, pct: 0.4, outcomes: [] };
const finished: Finished = { results: [], cancelled: false, error: null };

let emitProgress: (p: Progress) => void;
let emitFinished: (f: Finished) => void;
let emitAnalyze: (p: { done: number; total: number }) => void;
const unlistenProgress = vi.fn();
const unlistenFinished = vi.fn();
const unlistenAnalyze = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  resetMemoryForTests();
  mocked.loadStore.mockResolvedValue(null);
  mocked.saveStore.mockResolvedValue(undefined);
  mocked.expandPaths.mockImplementation(async (p) => p.filter((x) => x.endsWith(".pdf")));
  mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => doc(p.split("/").pop()!)));
  mocked.planLots.mockImplementation(async (docs) => orderedOf(docs));
  mocked.startMerge.mockResolvedValue(undefined);
  mocked.estimateSpace.mockResolvedValue({ needed: 1, free: 1000, volume: "C:", ok: true, critical: false });
  mocked.cancelMerge.mockResolvedValue(undefined);
  vi.mocked(onProgress).mockImplementation(async (cb) => {
    emitProgress = cb;
    return unlistenProgress;
  });
  vi.mocked(onFinished).mockImplementation(async (cb) => {
    emitFinished = cb;
    return unlistenFinished;
  });
  mocked.pauseMerge.mockResolvedValue(undefined);
  mocked.findDuplicates.mockResolvedValue([]);
  vi.mocked(onAnalyzeProgress).mockImplementation(async (cb) => {
    emitAnalyze = cb;
    return unlistenAnalyze;
  });
});
afterEach(cleanup);

const setup = (s: Settings = settings) => renderHook((props: { s: Settings }) => useBatch(props.s), { initialProps: { s } });
async function loaded(paths = ["C:/in/a.pdf"]) {
  const h = setup();
  await act(() => h.result.current.addPaths(paths));
  await waitFor(() => expect(h.result.current.ready).toBe(true));
  return h;
}

describe("useBatch: analizar", () => {
  it("al soltar rutas las expande, las analiza y calcula el plan", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/nota.txt"]);
    expect(mocked.expandPaths).toHaveBeenCalledWith(["C:/in/a.pdf", "C:/in/nota.txt"], true);
    expect(mocked.analyzePdfs).toHaveBeenCalledWith(["C:/in/a.pdf"], {});
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf"]);
    expect(h.result.current.plan?.lots).toHaveLength(1);
  });
  it("sin PDFs en lo soltado avisa y no analiza", async () => {
    const h = setup();
    await act(() => h.result.current.addPaths(["C:/in/nota.txt"]));
    expect(h.result.current.error).toMatch(/No se encontraron archivos PDF/);
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
  });
  it("con «Incluir subcarpetas» apagado se lo pide así al backend", async () => {
    const h = setup({ ...settings, includeSubfolders: false });
    await act(() => h.result.current.addPaths(["C:/in"]));
    expect(mocked.expandPaths).toHaveBeenCalledWith(["C:/in"], false);
  });
  it("un error de expandPaths se muestra en español y sin prefijo", async () => {
    mocked.expandPaths.mockRejectedValue(new Error("Error: invalid value: integer `-1`, expected u32"));
    const h = setup();
    await act(() => h.result.current.addPaths(["C:/in"]));
    expect(h.result.current.error).toBe("Un dato tiene un valor no válido.");
  });
});

describe("useBatch: plan obsoleto", () => {
  it("ready es falso mientras el plan no coincide con los límites actuales", async () => {
    const h = await loaded();
    let release!: (o: OrderedPlan) => void;
    mocked.planLots.mockImplementationOnce(() => new Promise((r) => (release = r)));
    h.rerender({ s: { ...settings, maxPages: 20 } });
    expect(h.result.current.ready).toBe(false);
    await waitFor(() => expect(mocked.planLots).toHaveBeenCalledTimes(2));
    expect(h.result.current.ready).toBe(false);
    await act(async () => release(orderedOf([doc("a.pdf")])));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
  });
  it("ready es falso mientras se analiza un documento nuevo", async () => {
    const h = await loaded();
    let release!: (d: DocInfo[]) => void;
    mocked.analyzePdfs.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await act(() => h.result.current.addPaths(["C:/in/b.pdf"]));
    expect(h.result.current.ready).toBe(false);
    expect(h.result.current.previewing).toBe(true);
    await act(async () => release([doc("b.pdf")]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.docs.map((d) => d.name)).toEqual(["a.pdf", "b.pdf"]);
  });
  it("cambiar el orden también deja el plan obsoleto hasta recalcularlo", async () => {
    const h = await loaded();
    h.rerender({ s: { ...settings, descending: true } });
    expect(h.result.current.ready).toBe(false);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(mocked.planLots).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "natural", true);
  });
  it("un plan que llega tarde de una configuración anterior se descarta", async () => {
    const h = await loaded();
    let release!: (o: OrderedPlan) => void;
    mocked.planLots.mockImplementationOnce(() => new Promise((r) => (release = r)));
    h.rerender({ s: { ...settings, maxPages: 20 } });
    await waitFor(() => expect(mocked.planLots).toHaveBeenCalledTimes(2));
    h.rerender({ s: { ...settings, maxPages: 30 } });
    await act(async () => release(orderedOf([doc("a.pdf")])));
    expect(h.result.current.ready).toBe(false);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
  });
});

describe("useBatch: iniciar y terminar", () => {
  it("el doble inicio solo envía una petición, con size y modified de cada documento", async () => {
    const h = await loaded();
    await act(async () => {
      h.result.current.start();
      h.result.current.start();
    });
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(mocked.startMerge.mock.calls[0][0].lots[0].inputs[0]).toMatchObject({ path: "C:/in/a.pdf", size: 100, modified: 1700000000 });
    expect(h.result.current.phase).toBe("running");
  });
  it("no inicia sin carpeta de destino", async () => {
    const h = setup({ ...settings, destination: "" });
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    expect(mocked.startMerge).not.toHaveBeenCalled();
  });
  it("el progreso se refleja y merge-finished lleva a la fase terminada", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => emitProgress(progress));
    expect(h.result.current.progress).toEqual(progress);
    act(() => emitFinished({ ...finished, error: "Se perdió el disco." }));
    expect(h.result.current.phase).toBe("finished");
    expect(h.result.current.finished?.error).toBe("Se perdió el disco.");
    expect(h.result.current.error).toBe("Se perdió el disco.");
  });
  it("tras terminar, reset vuelve a reposo con la lista vacía", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => emitFinished(finished));
    act(() => h.result.current.reset());
    expect(h.result.current.phase).toBe("idle");
    expect(h.result.current.paths).toEqual([]);
  });
  it("si startMerge falla muestra el motivo, vuelve a reposo y permite reintentar", async () => {
    mocked.startMerge.mockRejectedValueOnce("Error: missing field `dest`");
    const h = await loaded();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.phase).toBe("idle"));
    expect(h.result.current.error).toBe("Falta un dato obligatorio («dest»).");
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    // Recalcular el plan al volver a reposo no borra el motivo del fallo: la persona tiene que poder leerlo.
    expect(h.result.current.error).toBe("Falta un dato obligatorio («dest»).");
    await act(async () => h.result.current.start());
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
  });
});

describe("useBatch: orden manual (spec §5.2)", () => {
  const manual = { ...settings, order: "manual" as const };
  const loadedManual = async () => {
    const h = setup(manual);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    return h;
  };
  it("movePath sube y baja un documento y el plan se vuelve a calcular con ese orden", async () => {
    const h = await loadedManual();
    expect(h.result.current.docs.map((d) => d.name)).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
    act(() => h.result.current.movePath("C:/in/c.pdf", -1));
    await waitFor(() => expect(h.result.current.docs.map((d) => d.name)).toEqual(["a.pdf", "c.pdf", "b.pdf"]));
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/c.pdf", "C:/in/b.pdf"]);
    expect(mocked.planLots).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), "manual", false);
    act(() => h.result.current.movePath("C:/in/a.pdf", 1));
    await waitFor(() => expect(h.result.current.paths).toEqual(["C:/in/c.pdf", "C:/in/a.pdf", "C:/in/b.pdf"]));
  });
  it("moveToLot reubica documentos junto a otro lote del plan y devuelve true; con otro criterio no hace nada", async () => {
    // Dos lotes: [a, b] y [c, d].
    mocked.planLots.mockImplementation(async (docs) => {
      const half = Math.ceil(docs.length / 2);
      const lot = (n: number, ids: number[]) => ({ n, docs: ids, pages: ids.length * 10, estBytes: 100, exceeds: false });
      return {
        docs,
        plan: {
          lots: [lot(1, docs.slice(0, half).map((_, i) => i)), lot(2, docs.slice(half).map((_, i) => i + half))],
          pending: [],
          stats: { lots: 2, pages: docs.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
        },
      };
    });
    const h = setup(manual);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf", "C:/in/d.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    let ok = false;
    act(() => {
      ok = h.result.current.moveToLot(["C:/in/a.pdf"], 2);
    });
    expect(ok).toBe(true);
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/a.pdf", "C:/in/c.pdf", "C:/in/d.pdf"]);
    const other = setup(settings);
    await act(() => other.result.current.addPaths(["C:/in/a.pdf", "C:/in/b.pdf"]));
    await waitFor(() => expect(other.result.current.ready).toBe(true));
    act(() => {
      ok = other.result.current.moveToLot(["C:/in/a.pdf"], 2);
    });
    expect(ok).toBe(false);
    expect(other.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/b.pdf"]);
  });
  it("moveTo mueve un bloque delante de otro documento (o al final) y lo recuerda; soltar sobre sí mismo no hace nada", async () => {
    const h = await loadedManual();
    act(() => h.result.current.moveTo(["C:/in/c.pdf"], "C:/in/a.pdf"));
    expect(h.result.current.paths).toEqual(["C:/in/c.pdf", "C:/in/a.pdf", "C:/in/b.pdf"]);
    act(() => h.result.current.moveTo(["C:/in/c.pdf", "C:/in/a.pdf"], null));
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/c.pdf", "C:/in/a.pdf"]);
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledTimes(2));
    expect(mocked.saveStore).toHaveBeenLastCalledWith("memory", { schemaVersion: 1, manualOrder: { "c:/in/b.pdf": 0, "c:/in/c.pdf": 1, "c:/in/a.pdf": 2 } });
    act(() => h.result.current.moveTo(["C:/in/a.pdf"], "C:/in/a.pdf"));
    act(() => h.result.current.moveTo(["C:/in/a.pdf"], "C:/in/zzz.pdf"));
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/c.pdf", "C:/in/a.pdf"]);
    expect(mocked.saveStore).toHaveBeenCalledTimes(2);
  });
  it("al añadir los mismos archivos otra vez con el orden manual, entran en el orden recordado y los nuevos al final", async () => {
    mocked.loadStore.mockResolvedValue({ schemaVersion: 1, manualOrder: { "c:/in/c.pdf": 0, "c:/in/a.pdf": 1 } });
    const h = setup(manual);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/n.pdf", "C:/in/c.pdf"]));
    expect(h.result.current.paths).toEqual(["C:/in/c.pdf", "C:/in/a.pdf", "C:/in/n.pdf"]);
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });
  it("con otro criterio de orden no se consulta la memoria ni se guarda nada", async () => {
    const h = await loaded(["C:/in/b.pdf", "C:/in/a.pdf"]);
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/a.pdf"]);
    act(() => h.result.current.moveTo(["C:/in/a.pdf"], "C:/in/b.pdf"));
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/a.pdf"]);
    expect(mocked.loadStore).not.toHaveBeenCalled();
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });
  it("con otro criterio de orden, movePath no hace nada", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf"]);
    act(() => h.result.current.movePath("C:/in/b.pdf", -1));
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/b.pdf"]);
  });
});

describe("useBatch: cancelar", () => {
  it("llama a cancel_merge y devuelve true", async () => {
    const h = await loaded();
    let ok: boolean | undefined;
    await act(async () => void (ok = await h.result.current.cancel()));
    expect(mocked.cancelMerge).toHaveBeenCalledTimes(1);
    expect(ok).toBe(true);
  });
  it("si cancel_merge falla devuelve false y muestra el error", async () => {
    mocked.cancelMerge.mockRejectedValue(new Error("Error: no hay unión en curso"));
    const h = await loaded();
    let ok: boolean | undefined;
    await act(async () => void (ok = await h.result.current.cancel()));
    expect(ok).toBe(false);
    expect(h.result.current.error).toBe("no hay unión en curso");
  });
});

describe("useBatch: eventos", () => {
  it("se des-suscribe de los tres eventos al desmontar", async () => {
    const h = setup();
    await act(async () => undefined);
    h.unmount();
    expect(unlistenProgress).toHaveBeenCalledTimes(1);
    expect(unlistenFinished).toHaveBeenCalledTimes(1);
    expect(unlistenAnalyze).toHaveBeenCalledTimes(1);
  });
  it("si se desmonta antes de que listen resuelva, da de baja en cuanto resuelve", async () => {
    let resolveP!: (u: () => void) => void;
    let resolveF!: (u: () => void) => void;
    let resolveA!: (u: () => void) => void;
    vi.mocked(onProgress).mockImplementation(() => new Promise((r) => (resolveP = r)));
    vi.mocked(onFinished).mockImplementation(() => new Promise((r) => (resolveF = r)));
    vi.mocked(onAnalyzeProgress).mockImplementation(() => new Promise((r) => (resolveA = r)));
    const h = setup();
    h.unmount();
    expect(unlistenProgress).not.toHaveBeenCalled();
    await act(async () => {
      resolveP(unlistenProgress);
      resolveF(unlistenFinished);
      resolveA(unlistenAnalyze);
    });
    expect(unlistenProgress).toHaveBeenCalledTimes(1);
    expect(unlistenFinished).toHaveBeenCalledTimes(1);
    expect(unlistenAnalyze).toHaveBeenCalledTimes(1);
  });
  it("tras desmontar los eventos tardíos no rompen nada", async () => {
    const h = setup();
    await act(async () => undefined);
    const cb = emitProgress;
    h.unmount();
    expect(() => cb(progress)).not.toThrow();
  });
  it("si listen falla muestra el motivo", async () => {
    vi.mocked(onProgress).mockRejectedValue(new Error("Error: Command plugin:event|listen not found"));
    const h = setup();
    await waitFor(() => expect(h.result.current.error).toMatch(/aplicación de escritorio/));
  });
});

describe("useBatch: fallo del análisis", () => {
  it("muestra el motivo real, no queda en «calculando» y permite reintentar", async () => {
    mocked.analyzePdfs.mockRejectedValueOnce(new Error("Error: No se pudo abrir C:/in/a.pdf"));
    const h = setup();
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.analysisFailed).toBe(true));
    expect(h.result.current.error).toBe("No se pudo abrir C:/in/a.pdf");
    expect(h.result.current.previewing).toBe(false);
    act(() => h.result.current.retry());
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.analysisFailed).toBe(false);
    expect(h.result.current.error).toBeNull();
  });
  it("tras un fallo se puede quitar todo para empezar de nuevo", async () => {
    mocked.analyzePdfs.mockRejectedValueOnce("boom");
    const h = setup();
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.analysisFailed).toBe(true));
    act(() => h.result.current.clear());
    expect(h.result.current.analysisFailed).toBe(false);
    expect(h.result.current.error).toBeNull();
    expect(h.result.current.paths).toEqual([]);
  });
  it("un fallo al añadir más archivos con un plan previo lo marca como fallo de análisis", async () => {
    const h = await loaded();
    mocked.analyzePdfs.mockRejectedValueOnce(new Error("disco lleno"));
    await act(() => h.result.current.addPaths(["C:/in/b.pdf"]));
    await waitFor(() => expect(h.result.current.analysisFailed).toBe(true));
    expect(h.result.current.ready).toBe(false);
  });
});

describe("useBatch: quitar sin reanalizar", () => {
  it("quitar una ruta no llama a analyzePdfs y mantiene los demás documentos", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf"]);
    mocked.analyzePdfs.mockClear();
    act(() => h.result.current.removePath("C:/in/a.pdf"));
    await waitFor(() => expect(h.result.current.docs.map((d) => d.name)).toEqual(["b.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
  });
  it("al añadir solo se analizan las rutas nuevas", async () => {
    const h = await loaded(["C:/in/a.pdf"]);
    mocked.analyzePdfs.mockClear();
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/b.pdf"]));
    await waitFor(() => expect(h.result.current.docs).toHaveLength(2));
    expect(mocked.analyzePdfs).toHaveBeenCalledTimes(1);
    expect(mocked.analyzePdfs).toHaveBeenCalledWith(["C:/in/b.pdf"], {});
  });
  it("quitar el último documento deja la lista vacía", async () => {
    const h = await loaded();
    act(() => h.result.current.removePath("C:/in/a.pdf"));
    await waitFor(() => expect(h.result.current.docs).toEqual([]));
    expect(h.result.current.plan).toBeNull();
  });
});

describe("useBatch: progreso del análisis", () => {
  it("expone done/total mientras analiza y vuelve a null al terminar", async () => {
    let finish!: (d: DocInfo[]) => void;
    mocked.analyzePdfs.mockImplementation(() => new Promise((r) => (finish = r)));
    const h = setup();
    await act(async () => undefined);
    expect(h.result.current.analyzeProgress).toBeNull();
    act(() => void h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.previewing).toBe(true));
    act(() => emitAnalyze({ done: 3, total: 20 }));
    expect(h.result.current.analyzeProgress).toEqual({ done: 3, total: 20 });
    await act(async () => finish([doc("a.pdf")]));
    await waitFor(() => expect(h.result.current.previewing).toBe(false));
    expect(h.result.current.analyzeProgress).toBeNull();
  });
  it("un evento fuera de un análisis no muestra progreso", async () => {
    const h = setup();
    await act(async () => undefined);
    act(() => emitAnalyze({ done: 1, total: 2 }));
    expect(h.result.current.analyzeProgress).toBeNull();
  });
  it("si listen del análisis falla muestra el motivo", async () => {
    vi.mocked(onAnalyzeProgress).mockRejectedValue(new Error("Error: Command plugin:event|listen not found"));
    const h = setup();
    await waitFor(() => expect(h.result.current.error).toMatch(/aplicación de escritorio/));
  });
});

describe("useBatch: pausa", () => {
  it("pause llama a pause_merge con el valor y devuelve true", async () => {
    const h = setup();
    expect(await h.result.current.pause(true)).toBe(true);
    expect(mocked.pauseMerge).toHaveBeenCalledWith(true);
    expect(await h.result.current.pause(false)).toBe(true);
    expect(mocked.pauseMerge).toHaveBeenLastCalledWith(false);
  });
  it("si pause_merge falla devuelve false y muestra el error", async () => {
    mocked.pauseMerge.mockRejectedValue(new Error("Error: no hay unión en curso"));
    const h = setup();
    let ok = true;
    await act(async () => {
      ok = await h.result.current.pause(true);
    });
    expect(ok).toBe(false);
    expect(h.result.current.error).toBe("no hay unión en curso");
  });
  it("la pausa pedida vive en el hook (no en el panel) y una corrida nueva empieza sin pausa", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    const control = h.result.current.runControl;
    await act(() => control.togglePause(h.result.current.pause));
    expect(mocked.pauseMerge).toHaveBeenCalledWith(true);
    // Mismo objeto en cada render: el panel que se vuelve a montar lee la misma pausa.
    h.rerender({ s: settings });
    expect(h.result.current.runControl).toBe(control);
    expect(h.result.current.runControl.get().paused).toBe(true);
    act(() => emitFinished(finished));
    act(() => h.result.current.reset());
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    expect(h.result.current.runControl.get().paused).toBe(false);
  });
  it("el reloj de la unión deja de contar cuando el motor confirma la pausa, sin panel a la vista", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const h = await loaded();
      await act(async () => h.result.current.start());
      const control = h.result.current.runControl;
      await act(() => control.togglePause(h.result.current.pause));
      act(() => emitProgress({ ...progress, paused: true }));
      const frozen = control.elapsedSeconds();
      vi.setSystemTime(Date.now() + 10_000);
      expect(control.elapsedSeconds()).toBe(frozen);
      act(() => emitProgress({ ...progress, paused: false }));
      vi.setSystemTime(Date.now() + 3_000);
      expect(control.elapsedSeconds()).toBe(frozen + 3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useBatch: duplicados por contenido", () => {
  const dup = { ...settings, checkDuplicates: true };
  const loadedDup = async (paths: string[]) => {
    const h = setup(dup);
    await act(() => h.result.current.addPaths(paths));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    return h;
  };
  it("con el ajuste apagado no llama a find_duplicates", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf"]);
    expect(mocked.findDuplicates).not.toHaveBeenCalled();
    expect(h.result.current.duplicates.size).toBe(0);
  });
  it("con el ajuste activo marca como duplicadas las copias posteriores, no la primera", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/c.pdf"]]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(1));
    expect(mocked.findDuplicates).toHaveBeenCalledWith(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    expect([...h.result.current.duplicates]).toEqual(["C:/in/c.pdf"]);
    // Nada se descarta por sí solo.
    expect(h.result.current.paths).toHaveLength(3);
  });
  it("solo envía los documentos analizados con éxito", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths) =>
      paths.map((p) => ({ ...doc(p.split("/").pop()!), status: p.endsWith("roto.pdf") ? ("corrupt" as const) : ("ok" as const) })),
    );
    await loadedDup(["C:/in/a.pdf", "C:/in/roto.pdf", "C:/in/b.pdf"]);
    await waitFor(() => expect(mocked.findDuplicates).toHaveBeenCalledWith(["C:/in/a.pdf", "C:/in/b.pdf"]));
  });
  it("duplicateGroups expone los grupos vigentes, cada uno en el orden de la lista, y se encoge al quitar miembros", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/c.pdf", "C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    await waitFor(() => expect(h.result.current.duplicateGroups).toHaveLength(1));
    expect(h.result.current.duplicateGroups[0]).toEqual(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    act(() => h.result.current.removePaths(["C:/in/b.pdf"]));
    await waitFor(() => expect(h.result.current.duplicateGroups[0]).toEqual(["C:/in/a.pdf", "C:/in/c.pdf"]));
    act(() => h.result.current.removePaths(["C:/in/c.pdf"]));
    await waitFor(() => expect(h.result.current.duplicateGroups).toEqual([]));
  });
  it("con «Verificar duplicados» apagado no hay grupos", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf"]);
    expect(h.result.current.duplicateGroups).toEqual([]);
  });
  it("removeDuplicates quita solo las copias", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(1));
    act(() => h.result.current.removeDuplicates());
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf"]);
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(0));
  });
  it("no repite la llamada si la lista no cambió", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(1));
    h.rerender({ s: { ...dup, maxPages: 20 } });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(mocked.findDuplicates).toHaveBeenCalledTimes(1);
    expect(h.result.current.duplicates.size).toBe(1);
  });
  it("tras quitar duplicados no vuelve a llamar: la lista restante ya estaba verificada", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(1));
    act(() => h.result.current.removeDuplicates());
    await waitFor(() => expect(h.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/c.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(mocked.findDuplicates).toHaveBeenCalledTimes(1);
    expect(h.result.current.duplicates.size).toBe(0);
  });
  it("un archivo nuevo sí vuelve a verificar", async () => {
    mocked.findDuplicates.mockResolvedValue([]);
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await waitFor(() => expect(mocked.findDuplicates).toHaveBeenCalledTimes(1));
    await act(async () => h.result.current.addPaths(["C:/in/c.pdf"]));
    await waitFor(() => expect(mocked.findDuplicates).toHaveBeenCalledTimes(2));
  });
  it("activar el ajuste después también verifica", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf"]);
    h.rerender({ s: dup });
    await waitFor(() => expect(h.result.current.duplicates.size).toBe(1));
  });
  it("si find_duplicates falla muestra el error y no bloquea la unión", async () => {
    mocked.findDuplicates.mockRejectedValue(new Error("Error: sin acceso"));
    const h = await loadedDup(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await waitFor(() => expect(h.result.current.error).toBe("sin acceso"));
    expect(h.result.current.duplicates.size).toBe(0);
    expect(h.result.current.ready).toBe(true);
    await act(async () => h.result.current.start());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
  });
});

describe("useBatch: contraseñas", () => {
  const enc = (name: string, status: DocInfo["status"] = "needsPassword"): DocInfo => ({
    path: `C:/in/${name}`,
    name,
    size: 100,
    pages: null,
    status,
    modified: 1,
  });
  /** Plan que deja fuera los documentos que no están ok, como el backend. */
  const planSplit = async (docs: DocInfo[]): Promise<OrderedPlan> => {
    const okIdx = docs.map((d, i) => (d.status === "ok" ? i : -1)).filter((i) => i >= 0);
    return {
      docs,
      plan: {
        lots: okIdx.length ? [{ n: 1, docs: okIdx, pages: okIdx.length * 10, estBytes: 100, exceeds: false }] : [],
        pending: docs.map((d, i) => (d.status === "ok" ? -1 : i)).filter((i) => i >= 0),
        stats: { lots: okIdx.length ? 1 : 0, pages: okIdx.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    };
  };
  /** Backend simulado: «clave-x» abre c.pdf y d.pdf; cualquier otra da wrongPassword. */
  const fakeAnalyze = async (paths: string[], pw: Record<string, string>) =>
    paths.map((p) => {
      const name = p.split("/").pop()!;
      if (name === "a.pdf") return doc(name);
      const given = pw[p];
      if (given === undefined) return enc(name);
      return given === "clave-x" ? { ...doc(name), pages: 7 } : enc(name, "wrongPassword");
    });
  beforeEach(() => {
    mocked.analyzePdfs.mockImplementation(fakeAnalyze);
    mocked.planLots.mockImplementation(async (d) => planSplit(d));
  });
  const withEncrypted = () => loaded(["C:/in/a.pdf", "C:/in/c.pdf", "C:/in/d.pdf"]);
  const statusOf = (h: Awaited<ReturnType<typeof withEncrypted>>, name: string) =>
    h.result.current.docs.find((d) => d.name === name)?.status;

  it("una contraseña buena desbloquea el documento y entra en el plan", async () => {
    const h = await withEncrypted();
    expect(statusOf(h, "c.pdf")).toBe("needsPassword");
    let r: unknown;
    await act(async () => {
      r = await h.result.current.tryPassword("C:/in/c.pdf", "clave-x");
    });
    expect(r).toBe("ok");
    expect(mocked.analyzePdfs).toHaveBeenLastCalledWith(["C:/in/c.pdf"], { "C:/in/c.pdf": "clave-x" });
    await waitFor(() => expect(statusOf(h, "c.pdf")).toBe("ok"));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.plan!.lots[0].docs).toHaveLength(2);
  });

  it("una contraseña mala deja wrongPassword y se puede reintentar sin límite", async () => {
    const h = await withEncrypted();
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        expect(await h.result.current.tryPassword("C:/in/c.pdf", "mala")).toBe("wrongPassword");
      });
    }
    await waitFor(() => expect(statusOf(h, "c.pdf")).toBe("wrongPassword"));
    await act(async () => {
      expect(await h.result.current.tryPassword("C:/in/c.pdf", "clave-x")).toBe("ok");
    });
    await waitFor(() => expect(statusOf(h, "c.pdf")).toBe("ok"));
  });

  it("aplicar a todos prueba todos los cifrados pendientes y solo desbloquea los que la aceptan", async () => {
    mocked.analyzePdfs.mockImplementation(async (paths, pw) =>
      (await fakeAnalyze(paths, pw)).map((d) => (d.name === "d.pdf" && pw[d.path] === "clave-x" ? enc("d.pdf", "wrongPassword") : d)),
    );
    const h = await withEncrypted();
    await act(async () => {
      expect(await h.result.current.applyPasswordToAll("clave-x")).toBe(1);
    });
    expect(mocked.analyzePdfs).toHaveBeenLastCalledWith(["C:/in/c.pdf", "C:/in/d.pdf"], { "C:/in/c.pdf": "clave-x", "C:/in/d.pdf": "clave-x" });
    await waitFor(() => expect(statusOf(h, "c.pdf")).toBe("ok"));
    // Los que no la aceptan quedan como estaban (nunca probados: siguen pidiendo contraseña).
    expect(statusOf(h, "d.pdf")).toBe("needsPassword");
  });

  it("aplicar a todos no cambia a «incorrecta» un documento que el usuario nunca probó", async () => {
    const h = await withEncrypted();
    await act(async () => {
      await h.result.current.applyPasswordToAll("otra");
    });
    expect(statusOf(h, "c.pdf")).toBe("needsPassword");
    expect(statusOf(h, "d.pdf")).toBe("needsPassword");
  });

  it("Unir lleva la contraseña solo de los desbloqueados y en ningún otro sitio", async () => {
    const h = await withEncrypted();
    await act(async () => {
      await h.result.current.tryPassword("C:/in/c.pdf", "clave-x");
    });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    const req = mocked.startMerge.mock.calls[0][0];
    const byPath = Object.fromEntries(req.lots.flatMap((l) => l.inputs).map((i) => [i.path, i.password]));
    expect(byPath).toEqual({ "C:/in/a.pdf": null, "C:/in/c.pdf": "clave-x" });
    expect(JSON.stringify(req).split("clave-x")).toHaveLength(2);
  });

  it("las contraseñas nunca llegan a planLots, findDuplicates, saveStore ni al almacenamiento del navegador", async () => {
    const saveStore = vi.fn();
    (mocked as unknown as { saveStore: unknown }).saveStore = saveStore;
    const h = await withEncrypted();
    await act(async () => {
      await h.result.current.tryPassword("C:/in/c.pdf", "clave-x");
      await h.result.current.applyPasswordToAll("clave-x");
    });
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    const seen = JSON.stringify([mocked.planLots.mock.calls, mocked.findDuplicates.mock.calls, saveStore.mock.calls]);
    expect(seen).not.toContain("clave-x");
    const dump = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(dump).not.toContain("clave-x");
  });

  it("indica si el lote incluye un cifrado de origen", async () => {
    const h = await withEncrypted();
    expect(h.result.current.hasEncryptedSource).toBe(false);
    await act(async () => {
      await h.result.current.tryPassword("C:/in/c.pdf", "clave-x");
    });
    await waitFor(() => expect(h.result.current.hasEncryptedSource).toBe(true));
  });

  it("Quitar todo olvida las contraseñas", async () => {
    const h = await withEncrypted();
    await act(async () => {
      await h.result.current.tryPassword("C:/in/c.pdf", "clave-x");
    });
    act(() => h.result.current.clear());
    await act(() => h.result.current.addPaths(["C:/in/c.pdf"]));
    await waitFor(() => expect(statusOf(h, "c.pdf")).toBe("needsPassword"));
    expect(mocked.analyzePdfs).toHaveBeenLastCalledWith(["C:/in/c.pdf"], {});
  });

  it("se puede unir sin resolver los pendientes", async () => {
    const h = await withEncrypted();
    expect(h.result.current.plan!.pending).toHaveLength(2);
    await act(async () => h.result.current.start());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
  });
});

describe("useBatch: pendientes que quedan fuera", () => {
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
  async function joined() {
    const h = await loaded(["C:/in/a.pdf", "C:/in/clave.pdf", "C:/in/roto.pdf"]);
    await act(async () => h.result.current.start());
    act(() => emitFinished({ results: [{ n: 1, file: "L.pdf", pages: 10, bytes: 9, status: "sealed", error: null }], cancelled: false, error: null }));
    return h;
  }

  it("al iniciar recuerda los pendientes (nombre, ruta, estado), sin contraseñas", async () => {
    const h = await joined();
    expect(h.result.current.leftOut).toEqual([
      { path: "C:/in/clave.pdf", name: "clave.pdf", status: "needsPassword" },
      { path: "C:/in/roto.pdf", name: "roto.pdf", status: "corrupt" },
    ]);
    expect(JSON.stringify(h.result.current.leftOut)).not.toContain("password");
  });
  it("si todo entra en lotes, leftOut queda vacío", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => emitFinished({ ...finished, results: [] }));
    expect(h.result.current.leftOut).toEqual([]);
  });
  it("retryPending vuelve a la revisión con SOLO los pendientes, sin reanalizarlos, y limpia el resultado", async () => {
    const h = await joined();
    mocked.analyzePdfs.mockClear();
    act(() => h.result.current.retryPending());
    expect(h.result.current.phase).toBe("idle");
    expect(h.result.current.finished).toBeNull();
    expect(h.result.current.paths).toEqual(["C:/in/clave.pdf", "C:/in/roto.pdf"]);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.docs.map((d) => d.name)).toEqual(["clave.pdf", "roto.pdf"]);
    expect(h.result.current.plan?.pending).toHaveLength(2);
    expect(h.result.current.leftOut).toEqual([]);
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
  });
  it("tras reintentar, desbloquear el protegido y unir envía solo ese documento, con su clave", async () => {
    const h = await joined();
    act(() => h.result.current.retryPending());
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => void (await h.result.current.tryPassword("C:/in/clave.pdf", "clave-x")));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    const req = mocked.startMerge.mock.calls[mocked.startMerge.mock.calls.length - 1][0];
    expect(req.lots).toHaveLength(1);
    expect(req.lots[0].inputs).toEqual([expect.objectContaining({ path: "C:/in/clave.pdf", password: "clave-x" })]);
  });
  it("tras unir con un protegido ya desbloqueado, solo vuelven los pendientes que quedaron fuera", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/clave.pdf", "C:/in/roto.pdf"]);
    await act(async () => void (await h.result.current.tryPassword("C:/in/clave.pdf", "clave-x")));
    await waitFor(() => expect(h.result.current.plan?.lots[0].docs).toHaveLength(2));
    await act(async () => h.result.current.start());
    act(() => emitFinished({ results: [{ n: 1, file: "L.pdf", pages: 20, bytes: 9, status: "sealed", error: null }], cancelled: false, error: null }));
    expect(h.result.current.leftOut.map((l) => l.name)).toEqual(["roto.pdf"]);
    act(() => h.result.current.retryPending());
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.paths).toEqual(["C:/in/roto.pdf"]);
  });
  it("reset (Nuevo lote) olvida los pendientes", async () => {
    const h = await joined();
    act(() => h.result.current.reset());
    expect(h.result.current.leftOut).toEqual([]);
  });
});

describe("useBatch: quitar varios", () => {
  it("removePaths quita todas las rutas indicadas y sus contraseñas, sin reanalizar", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    mocked.analyzePdfs.mockClear();
    act(() => h.result.current.removePaths(["C:/in/a.pdf", "C:/in/c.pdf"]));
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf"]);
    await waitFor(() => expect(h.result.current.docs.map((d) => d.name)).toEqual(["b.pdf"]));
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
  });
});

describe("useBatch: quitar con posibilidad de deshacer", () => {
  it("removeWithUndo quita y restorePaths devuelve cada documento a su lugar, con su contraseña", async () => {
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    let snap: ReturnType<typeof h.result.current.removeWithUndo> = null;
    act(() => {
      snap = h.result.current.removeWithUndo(["C:/in/b.pdf"]);
    });
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/c.pdf"]);
    expect(snap).toMatchObject({ removed: ["C:/in/b.pdf"], before: ["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"] });
    act(() => h.result.current.restorePaths(snap!));
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
  });
  it("sin nada que quitar devuelve null y no toca la lista", async () => {
    const h = await loaded(["C:/in/a.pdf"]);
    let snap: unknown = "x";
    act(() => {
      snap = h.result.current.removeWithUndo(["C:/in/zz.pdf"]);
    });
    expect(snap).toBeNull();
    expect(h.result.current.paths).toEqual(["C:/in/a.pdf"]);
  });
  it("duplicatePaths lista las copias para quitarlas con aviso", async () => {
    mocked.findDuplicates.mockResolvedValue([["C:/in/a.pdf", "C:/in/b.pdf"]]);
    const h = setup({ ...settings, checkDuplicates: true });
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/b.pdf"]));
    await waitFor(() => expect(h.result.current.duplicatePaths).toEqual(["C:/in/b.pdf"]));
  });
});

describe("useBatch: aviso al terminar una unión (para el historial)", () => {
  const withCallback = (onRun: (f: Finished, run: unknown) => void) => renderHook(() => useBatch(settings, onRun));
  async function started(onRun: (f: Finished, run: unknown) => void) {
    const h = withCallback(onRun);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    return h;
  }

  it("al terminar entrega el resultado con las reglas de la unión, el inicio y la duración", async () => {
    const onRun = vi.fn();
    vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValue(5500);
    await started(onRun);
    act(() => emitFinished(finished));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun.mock.calls[0][0]).toEqual(finished);
    expect(onRun.mock.calls[0][1]).toMatchObject({ startedAt: 1000, durationMs: 4500, settings, leftOut: [] });
    vi.restoreAllMocks();
  });

  it("también avisa si se cancela o falla", async () => {
    const onRun = vi.fn();
    await started(onRun);
    act(() => emitFinished({ ...finished, cancelled: true }));
    expect(onRun.mock.calls[0][0].cancelled).toBe(true);
  });

  it("los pendientes que quedaron fuera viajan con su causa y sin contraseñas", async () => {
    const onRun = vi.fn();
    mocked.analyzePdfs.mockImplementation(async (paths) => paths.map((p) => ({ ...doc(p.split("/").pop()!), status: p.includes("p.pdf") ? ("needsPassword" as const) : ("ok" as const) })));
    mocked.planLots.mockImplementation(async (docs) => ({
      docs,
      plan: { lots: [{ n: 1, docs: [0], pages: 10, estBytes: 100, exceeds: false }], pending: [1], stats: { lots: 1, pages: 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 } },
    }));
    const h = withCallback(onRun);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf", "C:/in/p.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    act(() => emitFinished(finished));
    expect(onRun.mock.calls[0][1].leftOut).toEqual([{ path: "C:/in/p.pdf", name: "p.pdf", status: "needsPassword" }]);
  });

  it("un fallo del callback no rompe la unión", async () => {
    const h = await started(() => {
      throw new Error("boom");
    });
    act(() => emitFinished(finished));
    expect(h.result.current.phase).toBe("finished");
  });

  it("sin callback todo sigue igual", async () => {
    const h = setup();
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    act(() => emitFinished(finished));
    expect(h.result.current.phase).toBe("finished");
  });
});

describe("useBatch: identidad de la corrida (runId)", () => {
  const runIdOfStart = () => (mocked.startMerge.mock.calls.at(-1)![0] as { runId?: string }).runId!;

  it("start genera un runId único por corrida y lo manda al motor", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    const first = runIdOfStart();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    act(() => emitFinished({ ...finished, runId: first }));
    act(() => h.result.current.reset());
    await act(() => h.result.current.addPaths(["C:/in/b.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    expect(runIdOfStart()).not.toBe(first);
  });
  it("ignora el progreso y el final de otra corrida", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => emitProgress({ ...progress, runId: "ajena" }));
    expect(h.result.current.progress).toBeNull();
    act(() => emitFinished({ ...finished, runId: "ajena", error: "no es mío" }));
    expect(h.result.current.phase).toBe("running");
    expect(h.result.current.error).toBeNull();
    const mine = runIdOfStart();
    act(() => emitProgress({ ...progress, runId: mine }));
    expect(h.result.current.progress?.runId).toBe(mine);
    act(() => emitFinished({ ...finished, runId: mine }));
    expect(h.result.current.phase).toBe("finished");
  });
  it("un evento sin runId se acepta solo con una corrida propia en curso", async () => {
    const h = await loaded();
    act(() => emitProgress(progress));
    expect(h.result.current.progress).toBeNull();
    act(() => emitFinished(finished));
    expect(h.result.current.phase).toBe("idle");
    await act(async () => h.result.current.start());
    act(() => emitProgress(progress));
    expect(h.result.current.progress).toEqual(progress);
    act(() => emitFinished(finished));
    expect(h.result.current.phase).toBe("finished");
  });
  it("si startMerge falla no queda corrida propia y los eventos sueltos se ignoran", async () => {
    mocked.startMerge.mockRejectedValueOnce("Error: x");
    const h = await loaded();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.phase).toBe("idle"));
    act(() => emitFinished(finished));
    expect(h.result.current.phase).toBe("idle");
  });
});

describe("useBatch: confirmación de «Sobrescribir» (spec §5.4)", () => {
  const overwrite: Settings = { ...settings, conflict: "overwrite" };
  const clash = [{ path: "C:/out/Lote_001_p10.pdf", name: "Lote_001_p10.pdf", bytes: 100 }];

  async function loadedOverwrite() {
    const h = setup(overwrite);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    return h;
  }

  it("con otra política no consulta nada y arranca directo", async () => {
    const h = await loaded();
    await act(async () => h.result.current.start());
    expect(mocked.listConflicts).not.toHaveBeenCalled();
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
  });
  it("con archivos que se pisarían, no arranca hasta que se confirma", async () => {
    mocked.listConflicts.mockResolvedValue(clash);
    const h = await loadedOverwrite();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.overwriteAsk).toEqual(clash));
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.phase).toBe("idle");
    expect(mocked.listConflicts.mock.calls[0][0].conflict).toBe("overwrite");
    await act(async () => h.result.current.confirmOverwrite());
    expect(h.result.current.overwriteAsk).toBeNull();
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.phase).toBe("running");
  });
  it("cancelar cierra la pregunta y no lanza ni escribe nada", async () => {
    mocked.listConflicts.mockResolvedValue(clash);
    const h = await loadedOverwrite();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.overwriteAsk).not.toBeNull());
    act(() => h.result.current.cancelOverwrite());
    expect(h.result.current.overwriteAsk).toBeNull();
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.phase).toBe("idle");
  });
  it("sin conflictos reales arranca sin preguntar", async () => {
    mocked.listConflicts.mockResolvedValue([]);
    const h = await loadedOverwrite();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(mocked.startMerge).toHaveBeenCalledTimes(1));
    expect(h.result.current.overwriteAsk).toBeNull();
  });
  it("si la consulta falla no sobrescribe: muestra el motivo y no arranca", async () => {
    mocked.listConflicts.mockRejectedValue("Error: carpeta ilegible");
    const h = await loadedOverwrite();
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.error).toBeTruthy());
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.phase).toBe("idle");
  });
  it("un segundo clic mientras se consulta no lanza otra consulta", async () => {
    let resolve!: (v: typeof clash) => void;
    mocked.listConflicts.mockImplementation(() => new Promise((r) => (resolve = r)));
    const h = await loadedOverwrite();
    await act(async () => h.result.current.start());
    await act(async () => h.result.current.start());
    expect(mocked.listConflicts).toHaveBeenCalledTimes(1);
    await act(async () => resolve(clash));
    expect(h.result.current.overwriteAsk).toEqual(clash);
  });
});

describe("useBatch: espacio en disco antes de unir (P7)", () => {
  const lacking = { needed: 2_000_000_000, free: 1_000_000_000, volume: "D:", ok: false, critical: false };

  it("si no cabe, no arranca: espera la decisión con lo que falta", async () => {
    mocked.estimateSpace.mockResolvedValue(lacking);
    const h = await loaded();
    await act(async () => h.result.current.start());
    expect(h.result.current.spaceAsk).toEqual(lacking);
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.phase).toBe("idle");
  });

  it("«Unir de todos modos» arranca; cancelar no lanza nada", async () => {
    mocked.estimateSpace.mockResolvedValue(lacking);
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => h.result.current.cancelSpace());
    expect(h.result.current.spaceAsk).toBeNull();
    expect(mocked.startMerge).not.toHaveBeenCalled();
    await act(async () => h.result.current.start());
    act(() => h.result.current.confirmSpace());
    expect(h.result.current.spaceAsk).toBeNull();
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.phase).toBe("running");
  });

  it("con un faltante crítico confirmar no arranca nada", async () => {
    mocked.estimateSpace.mockResolvedValue({ ...lacking, critical: true });
    const h = await loaded();
    await act(async () => h.result.current.start());
    act(() => h.result.current.confirmSpace());
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.spaceAsk?.critical).toBe(true);
  });

  it("si no se puede medir (consulta fallida) no bloquea: arranca", async () => {
    mocked.estimateSpace.mockRejectedValue(new Error("sin medida"));
    const h = await loaded();
    await act(async () => h.result.current.start());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.spaceAsk).toBeNull();
  });

  it("con «Sobrescribir», la pregunta de espacio llega después de confirmar el reemplazo", async () => {
    mocked.estimateSpace.mockResolvedValue(lacking);
    mocked.listConflicts.mockResolvedValue([{ path: "C:/out/L.pdf", name: "L.pdf", bytes: 1 }]);
    const h = renderHook(() => useBatch({ ...settings, conflict: "overwrite" }));
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    expect(h.result.current.overwriteAsk).not.toBeNull();
    expect(h.result.current.spaceAsk).toBeNull();
    await act(async () => h.result.current.confirmOverwrite());
    expect(h.result.current.overwriteAsk).toBeNull();
    expect(h.result.current.spaceAsk).toEqual(lacking);
    expect(mocked.startMerge).not.toHaveBeenCalled();
  });
});

describe("useBatch: archivos en uso y lotes fallidos que vuelven (P5)", () => {
  it("retryInUse vuelve a leer solo los documentos en uso y los incorpora al plan", async () => {
    let calls = 0;
    mocked.analyzePdfs.mockImplementation(async (paths) =>
      paths.map((p) => ({ ...doc(p.split("/").pop()!), status: p.includes("busy") && calls++ === 0 ? ("inUse" as const) : ("ok" as const) })),
    );
    mocked.planLots.mockImplementation(async (docs) => ({
      docs,
      plan: {
        lots: [{ n: 1, docs: docs.flatMap((d, i) => (d.status === "ok" ? [i] : [])), pages: 10, estBytes: 100, exceeds: false }],
        pending: docs.flatMap((d, i) => (d.status === "ok" ? [] : [i])),
        stats: { lots: 1, pages: 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    }));
    const h = await loaded(["C:/in/a.pdf", "C:/in/busy.pdf"]);
    expect(h.result.current.docs.find((d) => d.name === "busy.pdf")?.status).toBe("inUse");
    mocked.analyzePdfs.mockClear();
    await act(async () => h.result.current.retryInUse());
    expect(mocked.analyzePdfs).toHaveBeenCalledWith(["C:/in/busy.pdf"], {});
    await waitFor(() => expect(h.result.current.docs.find((d) => d.name === "busy.pdf")?.status).toBe("ok"));
    await waitFor(() => expect(h.result.current.plan?.pending).toEqual([]));
  });

  it("retryPending devuelve también los documentos de un lote que FALLÓ al escribirse, y no los de los sellados", async () => {
    mocked.planLots.mockImplementation(async (docs) => ({
      docs,
      plan: {
        lots: docs.map((_, i) => ({ n: i + 1, docs: [i], pages: 10, estBytes: 100, exceeds: false })),
        pending: [],
        stats: { lots: docs.length, pages: 10 * docs.length, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
      },
    }));
    const h = await loaded(["C:/in/a.pdf", "C:/in/b.pdf", "C:/in/c.pdf"]);
    await act(async () => h.result.current.start());
    const lot = (n: number, status: "sealed" | "failed", path: string) => ({
      n,
      file: status === "sealed" ? `L${n}.pdf` : null,
      pages: 10,
      bytes: 9,
      status,
      error: status === "failed" ? "disco lleno" : null,
      docs: [{ name: path.split("/").pop()!, path, pages: 10, startPage: 1, endPage: 10, size: 100, modified: 1, original: null }],
    });
    act(() => emitFinished({ results: [lot(1, "sealed", "C:/in/a.pdf"), lot(2, "failed", "C:/in/b.pdf"), lot(3, "failed", "C:/in/c.pdf")] as unknown as Finished["results"], cancelled: false, error: null }));
    expect(h.result.current.phase).toBe("finished");
    mocked.analyzePdfs.mockClear();
    act(() => h.result.current.retryPending());
    expect(h.result.current.paths).toEqual(["C:/in/b.pdf", "C:/in/c.pdf"]);
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    expect(h.result.current.docs.map((d) => d.name)).toEqual(["b.pdf", "c.pdf"]);
    expect(mocked.analyzePdfs).not.toHaveBeenCalled();
    // y se puede volver a unir: la nueva petición lleva solo esos dos.
    await act(async () => h.result.current.start());
    const req = mocked.startMerge.mock.calls[mocked.startMerge.mock.calls.length - 1][0];
    expect(req.lots.flatMap((l) => l.inputs.map((i) => i.path))).toEqual(["C:/in/b.pdf", "C:/in/c.pdf"]);
  });
});

describe("useBatch: cifrado de salida (spec D)", () => {
  const PW = "clave-e2e";
  const encrypting: Settings = { ...settings, encryptOutput: true, verifyLevel: "standard" };

  async function loadedWith(s: Settings) {
    const h = setup(s);
    await act(() => h.result.current.addPaths(["C:/in/a.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    return h;
  }

  it("con el cifrado pedido no arranca: abre el diálogo de la clave como último paso", async () => {
    const h = await loadedWith(encrypting);
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.encryptAsk).toBe(true));
    expect(mocked.startMerge).not.toHaveBeenCalled();
    expect(h.result.current.phase).toBe("idle");
  });

  it("al confirmar, la clave viaja SOLO en la petición de unir; ninguna otra llamada la lleva", async () => {
    const h = await loadedWith(encrypting);
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.encryptAsk).toBe(true));
    await act(async () => h.result.current.confirmEncrypt({ user: PW }));
    expect(h.result.current.encryptAsk).toBe(false);
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    const sent = mocked.startMerge.mock.calls[0][0];
    expect(sent.post?.encrypt?.user).toBe(PW);
    expect(sent.post?.verify).toBe("standard");
    expect(JSON.stringify(mocked.estimateSpace.mock.calls)).not.toContain(PW);
    expect(JSON.stringify(mocked.listConflicts.mock.calls)).not.toContain(PW);
  });

  it("la clave no queda en el estado del hook tras lanzar", async () => {
    const h = await loadedWith(encrypting);
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.encryptAsk).toBe(true));
    await act(async () => h.result.current.confirmEncrypt({ user: PW }));
    const { passwords, error, finished, progress } = h.result.current;
    expect(JSON.stringify({ passwords, error, finished, progress })).not.toContain(PW);
  });

  it("cancelar el diálogo no une nada", async () => {
    const h = await loadedWith(encrypting);
    await act(async () => h.result.current.start());
    await waitFor(() => expect(h.result.current.encryptAsk).toBe(true));
    act(() => h.result.current.cancelEncrypt());
    expect(h.result.current.encryptAsk).toBe(false);
    expect(mocked.startMerge).not.toHaveBeenCalled();
  });

  it("sin cifrado pedido no hay diálogo y la petición no lleva «post» con el nivel rápido", async () => {
    const h = await loadedWith(settings);
    await act(async () => h.result.current.start());
    await waitFor(() => expect(mocked.startMerge).toHaveBeenCalledTimes(1));
    expect(h.result.current.encryptAsk).toBe(false);
    expect(mocked.startMerge.mock.calls[0][0].post).toBeUndefined();
  });
});
