// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, onAnalyzeProgress, onFinished, onProgress } from "../api";
import { useBatch, type RunInfo } from "../hooks";
import { resetMemoryForTests } from "../memoryStore";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type LotResult, type MergeRequest, type OrderedPlan, type Progress, type Settings } from "../types";

vi.mock("../api", () => ({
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
const settings: Settings = { ...DEFAULT_SETTINGS, destination: "C:/out", maxPages: 10 };
const PW = "clave-e2e";

const doc = (name: string): DocInfo => ({ path: `C:/in/${name}`, name, size: 100, pages: 10, status: "ok", modified: 1700000000 });
/** Tres lotes de un documento cada uno. */
const orderedOf = (docs: DocInfo[]): OrderedPlan => ({
  docs,
  plan: {
    lots: docs.map((_, i) => ({ n: i + 1, docs: [i], pages: 10, estBytes: 100, exceeds: false })),
    pending: [],
    stats: { lots: docs.length, pages: docs.length * 10, fill: 1, estBytes: 100, low: 0, exceeds: 0 },
  },
});
const resultOf = (n: number, status: LotResult["status"]): LotResult => ({
  n,
  file: status === "sealed" ? `Lote_00${n}.pdf` : null,
  output: status === "sealed" ? `C:/out/Lote_00${n}.pdf` : null,
  pages: 10,
  bytes: 100,
  status,
  error: status === "failed" ? "El documento ya no está." : null,
  docs: [{ name: `d${n}.pdf`, path: `C:/in/d${n}.pdf`, pages: 10, startPage: 1, endPage: 10, size: 100 }],
});
const done = (results: LotResult[], runId: string | undefined, extra: Partial<Finished> = {}): Finished => ({ results, cancelled: false, error: null, ...(runId ? { runId } : {}), ...extra });

let emitProgress: (p: Progress) => void;
let emitFinished: (f: Finished) => void;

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
  mocked.listConflicts.mockResolvedValue([]);
  mocked.findDuplicates.mockResolvedValue([]);
  vi.mocked(onProgress).mockImplementation(async (cb) => {
    emitProgress = cb;
    return () => undefined;
  });
  vi.mocked(onFinished).mockImplementation(async (cb) => {
    emitFinished = cb;
    return () => undefined;
  });
  vi.mocked(onAnalyzeProgress).mockImplementation(async () => () => undefined);
});
afterEach(cleanup);

const sent = (i: number): MergeRequest => mocked.startMerge.mock.calls[i][0];

/** Carga tres documentos, une y termina con el lote 2 fallido (sin pasar de «terminado»). */
async function failedRun(s: Settings = settings, onRun?: (f: Finished, r: RunInfo) => void, secret?: { user: string }) {
  const h = renderHook(() => useBatch(s, onRun));
  await act(() => h.result.current.addPaths(["C:/in/d1.pdf", "C:/in/d2.pdf", "C:/in/d3.pdf"]));
  await waitFor(() => expect(h.result.current.ready).toBe(true));
  await act(async () => h.result.current.start());
  if (secret) {
    await waitFor(() => expect(h.result.current.encryptAsk).toBe(true));
    await act(async () => h.result.current.confirmEncrypt(secret));
  }
  await waitFor(() => expect(mocked.startMerge).toHaveBeenCalledTimes(1));
  const runId = sent(0).runId;
  act(() => emitFinished(done([resultOf(1, "sealed"), resultOf(2, "failed"), resultOf(3, "sealed")], runId, { startedAt: "2026-12-16T10:30:00-05:00" })));
  expect(h.result.current.phase).toBe("finished");
  return h;
}

describe("useBatch: reintentar los lotes fallidos", () => {
  it("tras una corrida con un lote fallido se puede reintentar; sin fallidos o sin corrida, no", async () => {
    const h = await failedRun();
    expect(h.result.current.canRetryFailed).toBe(true);
    act(() => h.result.current.reset());
    expect(h.result.current.canRetryFailed).toBe(false);
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
  });

  it("lanza SOLO el lote fallido, con su número y el total del plan original, sin volver a la revisión", async () => {
    const h = await failedRun();
    const first = sent(0);
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
    const again = sent(1);
    expect(again.lots.map((l) => l.n)).toEqual([2]);
    expect(again.lots[0].inputs[0].path).toBe("C:/in/d2.pdf");
    expect(again.extras.retry).toEqual({ of: first.runId, attempt: 1, totalLots: 3, stamp: "2026-12-16T10:30:00-05:00" });
    expect(again.runId).not.toBe(first.runId);
    expect(again.extras.leftOut).toEqual([]);
    expect([again.dest, again.template, again.conflict]).toEqual([first.dest, first.template, first.conflict]);
    expect(h.result.current.phase).toBe("running");
    expect(h.result.current.runPlan?.lots.map((l) => l.n)).toEqual([2]);
    expect(h.result.current.plan?.lots).toHaveLength(3);
    expect(h.result.current.retryAttempts).toBe(1);
  });

  it("usa la petición guardada, no la lista actual: cambiar los ajustes después no la altera", async () => {
    const h = await failedRun();
    const first = sent(0);
    await act(async () => h.result.current.retryFailed());
    expect(sent(1).extras.rules).toEqual(first.extras.rules);
    expect(sent(1).lots[0]).toEqual(first.lots[1]);
  });

  it("al terminar funde el resultado: estado final por lote, «reintentado» y resumen; el progreso de otra corrida se ignora", async () => {
    const h = await failedRun();
    await act(async () => h.result.current.retryFailed());
    const runId = sent(1).runId;
    act(() => emitFinished(done([resultOf(1, "failed")], "otra-corrida")));
    expect(h.result.current.phase).toBe("running");
    act(() => emitProgress({ phase: "merge", lot: 2, lotsTotal: 1, pdfsDone: 0, pagesDone: 0, lotsSealed: 0, pct: 0, outcomes: [], runId: "otra-corrida" }));
    expect(h.result.current.progress).toBeNull();
    act(() => emitFinished(done([resultOf(2, "sealed")], runId, { startedAt: "2026-12-16T10:30:00-05:00" })));
    const f = h.result.current.finished!;
    expect(h.result.current.phase).toBe("finished");
    expect(f.results.map((r) => [r.n, r.status, r.retried ?? false])).toEqual([[1, "sealed", false], [2, "sealed", true], [3, "sealed", false]]);
    expect(f.retry).toEqual({ attempts: 1, requested: 1, sealed: 1 });
    expect(h.result.current.canRetryFailed).toBe(true);
  });

  it("el historial recibe UNA entrada: la misma identidad con el estado final y el número de reintentos", async () => {
    const onRun = vi.fn();
    const h = await failedRun(settings, onRun);
    expect(onRun).toHaveBeenCalledTimes(1);
    const firstInfo = onRun.mock.calls[0][1] as RunInfo;
    expect(firstInfo.retries).toBe(0);
    await act(async () => h.result.current.retryFailed());
    act(() => emitFinished(done([resultOf(2, "sealed")], sent(1).runId)));
    expect(onRun).toHaveBeenCalledTimes(2);
    const [merged, info] = onRun.mock.calls[1] as [Finished, RunInfo];
    expect(info.entryId).toBe(firstInfo.entryId);
    expect(info.startedAt).toBe(firstInfo.startedAt);
    expect(info.retries).toBe(1);
    expect(merged.results.filter((r) => r.status === "sealed")).toHaveLength(3);
  });

  it("máximo cinco reintentos por corrida; el sexto no se lanza y el contador es visible", async () => {
    const h = await failedRun();
    for (let i = 1; i <= 5; i++) {
      await act(async () => h.result.current.retryFailed());
      expect(h.result.current.retryAttempts).toBe(i);
      act(() => emitFinished(done([resultOf(2, "failed")], sent(i).runId)));
    }
    expect(mocked.startMerge).toHaveBeenCalledTimes(6);
    expect(sent(5).extras.retry?.attempt).toBe(5);
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(6);
    expect(h.result.current.phase).toBe("finished");
  });

  it("si el reintento no llega a empezar vuelve al resultado, dice por qué y no gasta un intento", async () => {
    const h = await failedRun();
    mocked.startMerge.mockRejectedValueOnce("Error: missing field `dest`");
    await act(async () => h.result.current.retryFailed());
    await waitFor(() => expect(h.result.current.phase).toBe("finished"));
    expect(h.result.current.retryError).toBe("Falta un dato obligatorio («dest»).");
    expect(h.result.current.retryAttempts).toBe(0);
    expect(h.result.current.finished?.results.find((r) => r.n === 2)?.status).toBe("failed");
    await act(async () => h.result.current.retryFailed());
    expect(h.result.current.retryAttempts).toBe(1);
    expect(h.result.current.retryError).toBeNull();
  });

  it("un lote que falla otra vez sigue fallido, marcado reintentado, y se puede volver a reintentar", async () => {
    const h = await failedRun();
    await act(async () => h.result.current.retryFailed());
    act(() => emitFinished(done([resultOf(2, "failed")], sent(1).runId)));
    expect(h.result.current.finished?.results[1]).toMatchObject({ n: 2, status: "failed", retried: true });
    expect(h.result.current.finished?.retry).toEqual({ attempts: 1, requested: 1, sealed: 0 });
    await act(async () => h.result.current.retryFailed());
    expect(sent(2).extras.retry).toMatchObject({ attempt: 2, totalLots: 3 });
  });

  it("durante el reintento no se puede lanzar otro", async () => {
    const h = await failedRun();
    await act(async () => h.result.current.retryFailed());
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
  });
});

describe("useBatch: reintentar con cifrado de salida", () => {
  const encrypting: Settings = { ...settings, encryptOutput: true };

  it("la clave se vuelve a pedir: sin ella no se lanza y el diálogo se abre", async () => {
    const h = await failedRun(encrypting, undefined, { user: PW });
    expect(sent(0).post?.encrypt?.user).toBe(PW);
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.encryptAsk).toBe(true);
  });

  it("al confirmar la clave viaja solo en la petición del reintento y no queda en el estado", async () => {
    const h = await failedRun(encrypting, undefined, { user: PW });
    await act(async () => h.result.current.retryFailed());
    await act(async () => h.result.current.confirmEncrypt({ user: "otra-clave-e2e" }));
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
    expect(sent(1).post?.encrypt?.user).toBe("otra-clave-e2e");
    expect(sent(1).extras.retry?.attempt).toBe(1);
    const { passwords, error, finished, progress, retryError } = h.result.current;
    expect(JSON.stringify({ passwords, error, finished, progress, retryError })).not.toContain("otra-clave-e2e");
    expect(JSON.stringify({ passwords, error, finished, progress, retryError })).not.toContain(PW);
    expect(JSON.stringify([mocked.listConflicts.mock.calls, mocked.estimateSpace.mock.calls])).not.toContain("otra-clave-e2e");
  });

  it("cancelar el diálogo no reintenta nada ni gasta un intento", async () => {
    const h = await failedRun(encrypting, undefined, { user: PW });
    await act(async () => h.result.current.retryFailed());
    act(() => h.result.current.cancelEncrypt());
    expect(h.result.current.encryptAsk).toBe(false);
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.retryAttempts).toBe(0);
    // Y una unión nueva posterior sigue pidiendo su propia clave, no la del reintento.
    await act(async () => h.result.current.retryFailed());
    await act(async () => h.result.current.confirmEncrypt({ owner: "clave-e2e" }));
    expect(sent(1).post?.encrypt).toMatchObject({ owner: "clave-e2e" });
  });
});

describe("useBatch: reintentar con la política «sobrescribir»", () => {
  const overwriting: Settings = { ...settings, conflict: "overwrite" };
  const file = { path: "C:/out/Lote_002.pdf", name: "Lote_002.pdf", bytes: 5 };

  async function overwriteRun() {
    const h = renderHook(() => useBatch(overwriting));
    await act(() => h.result.current.addPaths(["C:/in/d1.pdf", "C:/in/d2.pdf", "C:/in/d3.pdf"]));
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    await act(async () => h.result.current.start());
    await waitFor(() => expect(mocked.startMerge).toHaveBeenCalledTimes(1));
    act(() => emitFinished(done([resultOf(1, "sealed"), resultOf(2, "failed"), resultOf(3, "sealed")], sent(0).runId)));
    return h;
  }

  it("sin archivos que reemplazar lanza directo", async () => {
    const h = await overwriteRun();
    await act(async () => h.result.current.retryFailed());
    // La primera consulta fue la de la unión original; la segunda, la del reintento (solo el lote 2).
    expect(mocked.listConflicts).toHaveBeenCalledTimes(2);
    expect(mocked.listConflicts.mock.calls[1][0].lots.map((l) => l.n)).toEqual([2]);
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
  });

  it("si otro proceso dejó un archivo con ese nombre, pide confirmar antes de reemplazarlo", async () => {
    mocked.listConflicts.mockResolvedValueOnce([]).mockResolvedValueOnce([file]);
    const h = await overwriteRun();
    await act(async () => h.result.current.retryFailed());
    expect(h.result.current.overwriteAsk).toEqual([file]);
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    await act(async () => h.result.current.confirmOverwrite());
    expect(mocked.startMerge).toHaveBeenCalledTimes(2);
    expect(sent(1).extras.retry?.attempt).toBe(1);
  });

  it("si la persona no confirma, no se reintenta", async () => {
    mocked.listConflicts.mockResolvedValueOnce([]).mockResolvedValue([file]);
    const h = await overwriteRun();
    await act(async () => h.result.current.retryFailed());
    act(() => h.result.current.cancelOverwrite());
    expect(h.result.current.overwriteAsk).toBeNull();
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.retryAttempts).toBe(0);
  });

  it("si la consulta de conflictos falla, no se sobrescribe nada y se dice por qué", async () => {
    const h = await overwriteRun();
    mocked.listConflicts.mockRejectedValueOnce("Error: missing field `dest`");
    await act(async () => h.result.current.retryFailed());
    expect(mocked.startMerge).toHaveBeenCalledTimes(1);
    expect(h.result.current.retryError).toBe("Falta un dato obligatorio («dest»).");
  });
});
