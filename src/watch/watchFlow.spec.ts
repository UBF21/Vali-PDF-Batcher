import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ api: { loadStore: vi.fn(), saveStore: vi.fn().mockResolvedValue(undefined) } }));

import type { HistoryEntry } from "../history";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan } from "../types";
import { notifyBody, processBatch, type FlowCtx } from "./watchFlow";
import type { RunnerDeps } from "./watchRunner";
import { peekWatch, resetWatchForTests } from "./watchStore";

const doc = (name: string, o: Partial<DocInfo> = {}): DocInfo => ({ path: `C:\\e\\${name}`, name, size: 10, pages: 1, status: "ok", modified: 5, ...o });
const batch = (docs: DocInfo[]) => ({ runId: "watch-1", files: docs.map((d) => ({ path: d.path, size: d.size, mtime: d.modified })) });

function deps(docs: DocInfo[], finished: Finished): RunnerDeps {
  const okIdx = docs.flatMap((d, i) => (d.status === "ok" ? [i] : []));
  const plan: OrderedPlan = { docs, plan: { lots: okIdx.length ? [{ n: 1, docs: okIdx, pages: 1, estBytes: 1, exceeds: false }] : [], pending: docs.flatMap((d, i) => (d.status === "ok" ? [] : [i])), stats: {} as never } };
  return {
    analyze: async () => docs,
    detectBlank: async () => [],
    plan: async () => plan,
    destExists: async () => true,
    estimateSpace: async () => ({ needed: 1, free: 2, volume: "C:", ok: true, critical: false }),
    startMerge: async () => undefined,
    finished: () => ({ ready: Promise.resolve(), done: Promise.resolve(finished), stop: () => undefined }),
    sleep: async () => undefined,
    onQueued: () => undefined,
    stopped: () => false,
  };
}

const sealed = (docs: DocInfo[], status: "sealed" | "failed" = "sealed"): Finished => ({
  results: [{ n: 1, file: "Lote_001.pdf", pages: docs.length, bytes: 1, status, error: status === "failed" ? "x" : null, docs: docs.map((d) => ({ name: d.name, path: d.path, pages: 1, startPage: 1, endPage: 1, size: 1 })) }],
  cancelled: false,
  error: null,
  runId: "watch-1",
});

function ctxOf(d: RunnerDeps, over: Partial<FlowCtx> = {}) {
  const recorded: HistoryEntry[] = [];
  const acks: unknown[][] = [];
  const notes: string[] = [];
  let t = 1000;
  const ctx: FlowCtx = {
    settings: { ...DEFAULT_SETTINGS, destination: "C:\\s" },
    profile: { id: "default", name: "Predeterminado" },
    deps: d,
    describe: String,
    ack: async (...a) => (acks.push(a), []),
    record: (e) => void recorded.push(e),
    notify: (b) => void notes.push(b),
    now: () => (t += 500),
    ...over,
  };
  return { ctx, recorded, acks, notes };
}

beforeEach(() => resetWatchForTests());

describe("processBatch", () => {
  it("une, da el acuse con lo unido y lo pendiente, registra en el Historial como automática y avisa", async () => {
    const docs = [doc("a.pdf"), doc("b.pdf"), doc("cifrado.pdf", { status: "needsPassword" })];
    const ok = docs.slice(0, 2);
    const { ctx, recorded, acks, notes } = ctxOf(deps(docs, sealed(ok)));
    const r = await processBatch(batch(docs), ctx);
    expect(r).toEqual({ pause: null, gaveUp: [], changed: 0 });
    expect(acks).toEqual([["watch-1", [...ok, docs[2]].map((d) => ({ path: d.path, size: 10, mtime: 5 })), []]]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ auto: true, outcome: "warnings", destination: "C:\\s", pending: [{ name: "cifrado.pdf", status: "needsPassword" }] });
    const data = peekWatch();
    expect(data.processed.map((k) => k.path)).toEqual(ok.map((d) => d.path));
    expect(data.pending.map((p) => p.name)).toEqual(["cifrado.pdf"]);
    expect(data.log).toEqual([{ at: 1500, pdfs: 2, lots: 1, result: "warnings", runId: "watch-1", dest: "C:\\s", historyId: recorded[0].id }]);
    expect(notes).toEqual(["Se unieron 2 PDFs en 1 lotes. 1 PDFs necesitan atención."]);
  });

  it("los documentos de un lote fallido no se marcan como procesados y se reintentan", async () => {
    const docs = [doc("a.pdf")];
    const { ctx, acks } = ctxOf(deps(docs, sealed(docs, "failed")));
    await processBatch(batch(docs), ctx);
    expect(acks[0]).toEqual(["watch-1", [], [docs[0].path]]);
    expect(peekWatch().processed).toEqual([]);
    expect(peekWatch().log[0].result).toBe("failed");
  });

  it("un aborto (sin destino) pide pausar, no da acuse ni registra en el Historial", async () => {
    const docs = [doc("a.pdf")];
    const d = { ...deps(docs, sealed(docs)), destExists: async () => false };
    const { ctx, acks, recorded, notes } = ctxOf(d);
    const r = await processBatch(batch(docs), ctx);
    expect(r.pause).toBe("la carpeta de destino no existe");
    expect(acks).toEqual([]);
    expect(recorded).toEqual([]);
    expect(peekWatch().log[0].result).toBe("aborted");
    expect(notes[0]).toBe("La vigilancia se pausó: la carpeta de destino no existe");
  });

  it("sin la notificación pedida no avisa", async () => {
    const docs = [doc("a.pdf")];
    const { ctx } = ctxOf(deps(docs, sealed(docs)), { notify: null });
    await expect(processBatch(batch(docs), ctx)).resolves.toMatchObject({ pause: null });
  });
});

describe("notifyBody", () => {
  it("todo bien: cuántos PDFs y lotes", () => {
    const out = { kind: "merged" as const, finished: sealed([doc("a.pdf")]), request: {} as never, processed: [], failed: [], pending: [], changed: [], pdfs: 3 };
    expect(notifyBody(out, out.finished)).toBe("Se unieron 3 PDFs en 1 lotes.");
  });
  it("solo pendientes", () => {
    expect(notifyBody({ kind: "empty", pending: [{ path: "x", size: 1, mtime: 1, name: "x", status: "corrupt" }], changed: [] }, null)).toBe("1 PDFs necesitan atención.");
  });
});
