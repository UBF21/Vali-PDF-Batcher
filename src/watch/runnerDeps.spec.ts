import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (payload: unknown) => void;
const handlers = vi.hoisted(() => ({ finished: [] as Handler[], progress: [] as Handler[], unlisten: vi.fn() }));
const api = vi.hoisted(() => ({
  analyzePdfs: vi.fn(),
  detectBlankPages: vi.fn(),
  planLots: vi.fn(),
  dirStatus: vi.fn(),
  estimateSpace: vi.fn(),
  startMerge: vi.fn(),
}));
vi.mock("../api", () => ({
  api,
  onFinished: (cb: Handler) => (handlers.finished.push(cb), Promise.resolve(handlers.unlisten)),
  onProgress: (cb: Handler) => (handlers.progress.push(cb), Promise.resolve(handlers.unlisten)),
}));

import { appRunnerDeps, autoRunActive, autoRunId, listenRun, resetAutoRunForTests } from "./runnerDeps";

beforeEach(() => {
  handlers.finished.length = 0;
  handlers.progress.length = 0;
  handlers.unlisten.mockClear();
  resetAutoRunForTests();
  Object.values(api).forEach((f) => f.mockReset());
});

describe("eventos de la corrida automática", () => {
  it("solo atiende a su runId: progreso como «lote N de M» y el final", async () => {
    const steps: unknown[] = [];
    const run = listenRun("watch-7", (s) => steps.push(s));
    await run.ready;
    handlers.progress.forEach((h) => h({ runId: "manual-1", lot: 5, lotsTotal: 9 }));
    handlers.progress.forEach((h) => h({ runId: "watch-7", lot: 2, lotsTotal: 4 }));
    handlers.finished.forEach((h) => h({ runId: "manual-1", results: [] }));
    handlers.finished.forEach((h) => h({ runId: "watch-7", results: [], cancelled: false, error: null }));
    expect(await run.done).toMatchObject({ runId: "watch-7" });
    expect(steps).toEqual([{ kind: "running", lot: 2, total: 4 }]);
    run.stop();
    await vi.waitFor(() => expect(handlers.unlisten).toHaveBeenCalledTimes(2));
  });
});

describe("dependencias reales del pipeline", () => {
  it("analiza y detecta sin contraseñas, y el destino cuenta si existe y es local", async () => {
    const deps = appRunnerDeps({ onStep: () => undefined, stopped: () => false });
    await deps.analyze(["C:/a.pdf"]);
    await deps.detectBlank(["C:/a.pdf"], "normal");
    expect(api.analyzePdfs).toHaveBeenCalledWith(["C:/a.pdf"], {});
    expect(api.detectBlankPages).toHaveBeenCalledWith(["C:/a.pdf"], {}, "normal");
    api.dirStatus.mockResolvedValueOnce({ exists: true, writable: true, local: true }).mockResolvedValueOnce({ exists: false, writable: false, local: true });
    expect(await deps.destExists("C:/s")).toBe(true);
    expect(await deps.destExists("C:/s")).toBe(false);
  });

  it("marca la unión automática en curso desde que se lanza hasta su final, y la limpia si no arranca", async () => {
    const deps = appRunnerDeps({ onStep: () => undefined, stopped: () => false });
    const run = deps.finished("watch-9");
    await run.ready;
    api.startMerge.mockResolvedValueOnce(undefined);
    await deps.startMerge({ runId: "watch-9" } as never);
    expect(autoRunActive()).toBe(true);
    expect(autoRunId()).toBe("watch-9");
    handlers.finished.forEach((h) => h({ runId: "watch-9", results: [] }));
    await run.done;
    expect(autoRunActive()).toBe(false);
    api.startMerge.mockRejectedValueOnce("ocupado");
    await expect(deps.startMerge({ runId: "watch-10" } as never)).rejects.toBe("ocupado");
    expect(autoRunActive()).toBe(false);
  });

  it("en cola avisa «queued» y al arrancar pasa a «running»", () => {
    const steps: unknown[] = [];
    const deps = appRunnerDeps({ onStep: (s) => steps.push(s), stopped: () => false });
    deps.onQueued(true);
    deps.onQueued(false);
    expect(steps).toEqual([{ kind: "queued" }, { kind: "running", lot: 1, total: 0 }]);
  });
});
