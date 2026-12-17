// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Cb = (p: unknown) => void;
const ev = vi.hoisted(() => ({ state: [] as Cb[], batch: [] as Cb[], notice: [] as Cb[], finished: [] as Cb[], progress: [] as Cb[] }));
const api = vi.hoisted(() => ({
  loadStore: vi.fn(),
  saveStore: vi.fn(),
  watchStart: vi.fn(),
  watchStop: vi.fn(),
  watchAck: vi.fn(),
  cancelMerge: vi.fn(),
  analyzePdfs: vi.fn(),
  detectBlankPages: vi.fn(),
  planLots: vi.fn(),
  dirStatus: vi.fn(),
  estimateSpace: vi.fn(),
  startMerge: vi.fn(),
}));
const sub = vi.hoisted(() => (list: ((p: unknown) => void)[]) => (cb: (p: unknown) => void) => (list.push(cb), Promise.resolve(() => undefined)));
vi.mock("../api", () => ({ api, onWatchState: sub(ev.state), onWatchBatch: sub(ev.batch), onWatchNotice: sub(ev.notice), onFinished: sub(ev.finished), onProgress: sub(ev.progress) }));
const notifyWatch = vi.hoisted(() => vi.fn());
vi.mock("../notify", () => ({ notifyWatch }));

import { allProfiles } from "../profiles";
import { DEFAULT_SETTINGS, type DocInfo } from "../types";
import { resetAutoRunForTests } from "./runnerDeps";
import { useWatch } from "./useWatch";
import { DEFAULT_WATCH_CONFIG, peekWatch, resetWatchForTests } from "./watchStore";

const config = { ...DEFAULT_WATCH_CONFIG, folder: "C:\\Entrada", dest: "C:\\Salida", quietSecs: 5, minDocs: 1 };
const live = { phase: "idle", folder: "C:\\Entrada", docs: 0, stable: 0, minDocs: 1, secsLeft: null, reason: null };
const doc: DocInfo = { path: "C:\\Entrada\\a.pdf", name: "a.pdf", size: 10, pages: 2, status: "ok", modified: 7 };
const emit = (list: Cb[], payload: unknown) => act(() => list.forEach((cb) => cb(payload)));

function setup(stored: unknown) {
  api.loadStore.mockResolvedValue(stored);
  const record = vi.fn();
  const hook = renderHook(() => useWatch({ ready: true, settings: { ...DEFAULT_SETTINGS, language: "es" }, profiles: allProfiles([]), record }));
  return { ...hook, record };
}

beforeEach(() => {
  resetWatchForTests();
  resetAutoRunForTests();
  Object.values(ev).forEach((l) => (l.length = 0));
  Object.values(api).forEach((f) => f.mockReset().mockResolvedValue(undefined));
  notifyWatch.mockReset();
  api.watchStart.mockResolvedValue(live);
  api.watchAck.mockResolvedValue([]);
});

describe("useWatch", () => {
  it("al abrir detiene un sondeo anterior y NO vigila solo si no se pidió", async () => {
    const { result } = setup({ schemaVersion: 1, config });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(api.watchStop).toHaveBeenCalled());
    expect(api.watchStart).not.toHaveBeenCalled();
    expect(result.current.active).toBe(false);
  });

  it("con «Reanudar al abrir» vuelve a vigilar con las huellas guardadas", async () => {
    const processed = [{ path: "C:\\Entrada\\viejo.pdf", size: 1, mtime: 1 }];
    const { result } = setup({ schemaVersion: 1, config: { ...config, autostart: true }, processed });
    await waitFor(() => expect(result.current.active).toBe(true));
    expect(api.watchStart).toHaveBeenCalledWith(expect.objectContaining({ folder: "C:\\Entrada" }), processed, "es");
  });

  it("sin carpeta no arranca y dice por qué", async () => {
    const { result } = setup(null);
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => void (await result.current.start()));
    expect(result.current.error).toBe("Elige la carpeta a vigilar.");
    expect(api.watchStart).not.toHaveBeenCalled();
  });

  it("une el conjunto entregado, da el acuse, lo anota como automático y vuelve a esperar", async () => {
    const { result, record } = setup({ schemaVersion: 1, config: { ...config, autostart: true } });
    await waitFor(() => expect(result.current.active).toBe(true));
    api.analyzePdfs.mockResolvedValue([doc]);
    api.planLots.mockResolvedValue({ docs: [doc], plan: { lots: [{ n: 1, docs: [0], pages: 2, estBytes: 10, exceeds: false }], pending: [], stats: {} } });
    api.dirStatus.mockResolvedValue({ exists: true, writable: true, local: true });
    api.estimateSpace.mockResolvedValue({ needed: 1, free: 9, volume: "C:", ok: true, critical: false });
    await emit(ev.batch, { runId: "watch-1", files: [{ path: doc.path, size: 10, mtime: 7 }] });
    await waitFor(() => expect(api.startMerge).toHaveBeenCalled());
    expect(result.current.autoRunning).toBe(true);
    await emit(ev.progress, { runId: "watch-1", lot: 1, lotsTotal: 1 });
    expect(result.current.step).toEqual({ kind: "running", lot: 1, total: 1 });
    await emit(ev.finished, { runId: "watch-1", cancelled: false, error: null, results: [{ n: 1, file: "L.pdf", pages: 2, bytes: 1, status: "sealed", error: null, docs: [{ name: "a.pdf", path: doc.path, pages: 2, startPage: 1, endPage: 2, size: 1 }] }] });
    await waitFor(() => expect(api.watchAck).toHaveBeenCalledWith("watch-1", [{ path: doc.path, size: 10, mtime: 7 }], []));
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ auto: true, outcome: "ok" }));
    await waitFor(() => expect(result.current.step).toBeNull());
    expect(peekWatch().log[0]).toMatchObject({ result: "ok", pdfs: 1, lots: 1 });
    expect(notifyWatch).toHaveBeenCalledWith("Se unieron 1 PDFs en 1 lotes.");
  });

  it("si la carpeta desaparece, queda en pausa con el motivo y avisa", async () => {
    const { result } = setup({ schemaVersion: 1, config: { ...config, autostart: true } });
    await waitFor(() => expect(result.current.active).toBe(true));
    await emit(ev.state, { ...live, phase: "paused", reason: { code: "engine.watch.folderGone" } });
    await waitFor(() => expect(result.current.active).toBe(false));
    expect(result.current.error).toBe("En pausa: La carpeta ya no existe");
    expect(notifyWatch).toHaveBeenCalledWith("En pausa: La carpeta ya no existe");
  });

  it("el estado en vivo llega y «Detener» para el sondeo", async () => {
    const { result } = setup({ schemaVersion: 1, config: { ...config, autostart: true } });
    await waitFor(() => expect(result.current.active).toBe(true));
    await emit(ev.state, { ...live, phase: "settling", docs: 3, secsLeft: 18 });
    expect(result.current.state).toMatchObject({ phase: "settling", docs: 3, secsLeft: 18 });
    api.watchStop.mockClear();
    await act(async () => void (await result.current.stop()));
    expect(api.watchStop).toHaveBeenCalledTimes(1);
    expect(api.cancelMerge).not.toHaveBeenCalled();
    expect(result.current.active).toBe(false);
    // Un conjunto que llega después de «Detener» no se une.
    await emit(ev.batch, { runId: "tarde", files: [{ path: doc.path, size: 10, mtime: 7 }] });
    expect(api.analyzePdfs).not.toHaveBeenCalled();
  });

  it("los pendientes se cargan en un lote y dejan de mostrarse sin volver a tomarse", async () => {
    const pending = [{ path: "C:\\Entrada\\c.pdf", size: 3, mtime: 4, name: "c.pdf", status: "needsPassword" }];
    const { result } = setup({ schemaVersion: 1, config, pending });
    await waitFor(() => expect(result.current.data.pending).toHaveLength(1));
    let paths: string[] = [];
    act(() => void (paths = result.current.takePending()));
    expect(paths).toEqual(["C:\\Entrada\\c.pdf"]);
    expect(result.current.data.pending).toEqual([]);
    expect(peekWatch().processed).toEqual([{ path: "C:\\Entrada\\c.pdf", size: 3, mtime: 4 }]);
  });
});
