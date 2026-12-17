import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type DocInfo, type Finished, type OrderedPlan, type Settings } from "../types";
import { QUEUE_RETRY_MS, isMergeRunning, planConfigOf, runWatchBatch, settle, splitChanged, type RunnerDeps } from "./watchRunner";
import type { WatchBatchEvent } from "./types";

const doc = (name: string, o: Partial<DocInfo> = {}): DocInfo => ({ path: `C:\\entrada\\${name}`, name, size: 100, pages: 2, status: "ok", modified: 1_700_000_000, ...o });
const batchOf = (docs: DocInfo[]): WatchBatchEvent => ({ runId: "watch-1", files: docs.map((d) => ({ path: d.path, size: d.size, mtime: d.modified })) });
const settings: Settings = { ...DEFAULT_SETTINGS, destination: "C:\\salida", language: "es" };
const describeErr = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Plan de un lote con todos los `ok`; los demás, pendientes. */
const planOf = (docs: DocInfo[]): OrderedPlan => {
  const ok = docs.map((d, i) => [d, i] as const).filter(([d]) => d.status === "ok").map(([, i]) => i);
  const lots = ok.length > 0 ? [{ n: 1, docs: ok, pages: ok.length * 2, estBytes: 100, exceeds: false }] : [];
  return { docs, plan: { lots, pending: docs.map((d, i) => [d, i] as const).filter(([d]) => d.status !== "ok").map(([, i]) => i), stats: { lots: lots.length, pages: 0, fill: 0, estBytes: 0, exceeds: 0 } as never } };
};

const sealedAll = (docs: DocInfo[]): Finished => ({
  results: [{ n: 1, file: "Lote_001.pdf", pages: 4, bytes: 10, status: "sealed", error: null, docs: docs.map((d) => ({ name: d.name, path: d.path, pages: 2, startPage: 1, endPage: 2, size: 1 })) }],
  cancelled: false,
  error: null,
  runId: "watch-1",
});

function deps(docs: DocInfo[], o: Partial<RunnerDeps> = {}): RunnerDeps & { started: unknown[] } {
  const started: unknown[] = [];
  return {
    started,
    analyze: async () => docs,
    detectBlank: async () => [],
    plan: async (d) => planOf(d),
    destExists: async () => true,
    estimateSpace: async () => ({ needed: 1, free: 10, volume: "C:", ok: true, critical: false }),
    startMerge: async (r) => void started.push(r),
    finished: () => ({ ready: Promise.resolve(), done: Promise.resolve(sealedAll(docs.filter((d) => d.status === "ok"))), stop: () => undefined }),
    sleep: async () => undefined,
    onQueued: () => undefined,
    stopped: () => false,
    ...o,
  };
}

describe("runWatchBatch: pipeline sin interfaz", () => {
  it("une lo listo con el runId de la vigilancia, el destino y las reglas del perfil, sin contraseñas", async () => {
    const docs = [doc("a.pdf"), doc("b.pdf")];
    const d = deps(docs);
    const out = await runWatchBatch(batchOf(docs), { ...settings, maxPages: 7 }, d, describeErr);
    expect(out.kind).toBe("merged");
    const req = d.started[0] as { runId: string; dest: string; extras: { rules: { maxPages: number } }; lots: { inputs: { password: unknown }[] }[] };
    expect(req.runId).toBe("watch-1");
    expect(req.dest).toBe("C:\\salida");
    expect(req.extras.rules.maxPages).toBe(7);
    expect(req.lots[0].inputs.every((i) => i.password === null)).toBe(true);
    if (out.kind === "merged") {
      expect(out.processed.map((k) => k.path)).toEqual(docs.map((x) => x.path));
      expect(out.pdfs).toBe(2);
    }
  });

  it("los cifrados quedan pendientes y no se piden claves; los demás se unen", async () => {
    const docs = [doc("a.pdf"), doc("cifrado.pdf", { status: "needsPassword", pages: null })];
    const out = await runWatchBatch(batchOf(docs), settings, deps(docs), describeErr);
    expect(out.kind).toBe("merged");
    expect(out.pending).toEqual([{ path: docs[1].path, size: 100, mtime: docs[1].modified, name: "cifrado.pdf", status: "needsPassword" }]);
    if (out.kind === "merged") expect(out.processed.map((k) => k.path)).toEqual([docs[0].path]);
  });

  it("sin lotes (todo pendiente) no lanza ninguna unión", async () => {
    const docs = [doc("x.pdf", { status: "corrupt", pages: null })];
    const d = deps(docs);
    const out = await runWatchBatch(batchOf(docs), settings, d, describeErr);
    expect(out.kind).toBe("empty");
    expect(d.started).toEqual([]);
  });

  it("un archivo que cambió durante el análisis se deja fuera para la siguiente pasada", async () => {
    const docs = [doc("a.pdf"), doc("b.pdf")];
    const batch = batchOf(docs);
    batch.files[1].size = 50;
    const d = deps(docs);
    const out = await runWatchBatch(batch, settings, d, describeErr);
    expect(out.changed).toEqual([docs[1].path]);
    expect((d.started[0] as { lots: { inputs: unknown[] }[] }).lots[0].inputs).toHaveLength(1);
  });

  it("sin destino o sin espacio aborta ANTES de unir con el motivo", async () => {
    const docs = [doc("a.pdf")];
    const noDest = deps(docs, { destExists: async () => false });
    expect(await runWatchBatch(batchOf(docs), settings, noDest, describeErr)).toMatchObject({ kind: "aborted", reason: "la carpeta de destino no existe" });
    const full = deps(docs, { estimateSpace: async () => ({ needed: 100, free: 1, volume: "C:", ok: false, critical: true }) });
    expect(await runWatchBatch(batchOf(docs), settings, full, describeErr)).toMatchObject({ kind: "aborted", reason: "no hay espacio suficiente en el destino" });
    expect(noDest.started.length + full.started.length).toBe(0);
  });

  it("con una unión manual en curso espera en cola y reintenta cada 5 s hasta que termina", async () => {
    const docs = [doc("a.pdf")];
    const busy = '{"code":"engine.cmd.mergeRunning","params":{},"text":"Ya hay una unión en curso."}';
    let tries = 0;
    const queued: boolean[] = [];
    const sleep = vi.fn(async () => undefined);
    const d = deps(docs, {
      startMerge: async () => {
        if (++tries < 3) throw busy;
      },
      onQueued: (q) => void queued.push(q),
      sleep,
    });
    const out = await runWatchBatch(batchOf(docs), settings, d, describeErr);
    expect(out.kind).toBe("merged");
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(QUEUE_RETRY_MS);
    expect(queued).toEqual([true, true, false]);
  });

  it("detener la vigilancia mientras espera en cola aborta sin unir", async () => {
    const docs = [doc("a.pdf")];
    const d = deps(docs, { startMerge: async () => Promise.reject('{"code":"engine.cmd.mergeRunning"}'), stopped: () => true });
    expect((await runWatchBatch(batchOf(docs), settings, d, describeErr)).kind).toBe("aborted");
  });

  it("un error inesperado del motor no lanza: es un aborto con su motivo", async () => {
    const docs = [doc("a.pdf")];
    const out = await runWatchBatch(batchOf(docs), settings, deps(docs, { analyze: async () => Promise.reject(new Error("motor caído")) }), describeErr);
    expect(out).toEqual({ kind: "aborted", reason: "motor caído", pending: [], changed: [] });
  });

  it("las páginas en blanco solo se omiten sin persona con «omitir sin revisar»; si no, solo se anotan", async () => {
    const docs = [doc("a.pdf")];
    const blank = async () => [{ path: docs[0].path, pages: [{ page: 2, kind: "blank" as const }], scanned: 2, size: 100, modified: docs[0].modified }];
    const plans: DocInfo[][] = [];
    const run = (s: Partial<Settings>) => runWatchBatch(batchOf(docs), { ...settings, ...s }, deps(docs, { detectBlank: blank as never, plan: async (d) => (plans.push(d), planOf(d)) }), describeErr);
    await run({ blankAction: "omit", blankAutoOmit: true });
    await run({ blankAction: "omit", blankAutoOmit: false });
    expect(plans[0][0].omitPages).toEqual([2]);
    expect(plans[1][0].omitPages).toBeUndefined();
  });
});

describe("piezas sueltas", () => {
  it("settle: un documento con una pieza en un lote fallido cuenta como fallido", () => {
    const a = doc("a.pdf");
    const b = doc("b.pdf");
    const f: Finished = {
      cancelled: false,
      error: null,
      results: [
        { n: 1, file: "x", pages: 1, bytes: 1, status: "sealed", error: null, docs: [{ name: "a", path: a.path, pages: 1, startPage: 1, endPage: 1, size: 1 }, { name: "b", path: b.path, pages: 1, startPage: 2, endPage: 2, size: 1 }] },
        { n: 2, file: null, pages: 0, bytes: 0, status: "failed", error: "x", docs: [{ name: "b", path: b.path.toUpperCase(), pages: 1, startPage: 1, endPage: 1, size: 1 }] },
      ],
    };
    expect(settle(f, [a, b])).toEqual({ processed: [{ path: a.path, size: 100, mtime: a.modified }], failed: [b.path] });
  });

  it("splitChanged compara tamaño y fecha sin distinguir mayúsculas ni separadores", () => {
    const a = doc("a.pdf");
    expect(splitChanged([a], [{ path: "c:/ENTRADA/a.pdf", size: 100, mtime: a.modified }]).kept).toEqual([a]);
    expect(splitChanged([a], [{ path: a.path, size: 100, mtime: a.modified + 1 }]).changed).toEqual([a.path]);
  });

  it("reconoce el «ya hay una unión en curso» del motor por su código", () => {
    expect(isMergeRunning('{"code":"engine.cmd.mergeRunning","text":"x"}')).toBe(true);
    expect(isMergeRunning(new Error('{"code":"engine.cmd.noLots"}'))).toBe(false);
  });

  it("el plan usa los límites del perfil y no optimiza relleno con orden manual", () => {
    expect(planConfigOf({ ...settings, maxPages: 9, fillOptimize: true, order: "manual" })).toMatchObject({ maxPages: 9, fillLookahead: 0 });
  });
});
