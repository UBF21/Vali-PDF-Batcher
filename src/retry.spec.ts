import { describe, expect, it } from "vitest";
import { MAX_RETRIES, buildRetryRequest, hasSecret, mergeFinished, needsSecret, retryableLots, withoutSecrets, type LastRun } from "./retry";
import type { Finished, LotResult, MergeRequest } from "./types";

const doc = { name: "a.pdf", path: "C:/in/a.pdf", pages: 2, startPage: 1, endPage: 2, size: 10 };
const lotResult = (n: number, status: LotResult["status"], extra: Partial<LotResult> = {}): LotResult => ({
  n,
  file: status === "sealed" ? `Lote_${n}.pdf` : null,
  pages: 2,
  bytes: 100,
  status,
  error: status === "failed" ? "falló" : null,
  docs: [doc],
  ...extra,
});

const request = (extra: Partial<MergeRequest> = {}): MergeRequest => ({
  lots: [1, 2, 3].map((n) => ({ n, inputs: [{ path: `C:/in/d${n}.pdf`, password: n === 2 ? "clave-de-origen" : null, pages: 2, size: 10, modified: 5 }], first: `d${n}`, last: `d${n}`, folder: "in" })),
  dest: "C:/out",
  template: "Lote_{n:3}_de_{total}",
  layout: "flat",
  conflict: "rename",
  originals: "keep",
  originalsDir: "",
  bookmarks: true,
  runId: "original",
  extras: { locale: "es", hashes: false, summary: false, metadata: false, indexSheet: false, leftOut: [{ path: "C:/in/x.pdf", name: "x.pdf", status: "corrupt" }], exceeds: [1, 2], rules: { maxPages: 5, maxBytes: null, slackPercent: 0, order: "natural", descending: false, recutByWeight: true } },
  ...extra,
});

const last = (r: MergeRequest = request()): LastRun => ({ request: r, runId: "original", stamp: "2026-12-16T10:30:00-05:00" });
const finished = (results: LotResult[], extra: Partial<Finished> = {}): Finished => ({ results, cancelled: false, error: null, ...extra });

describe("retryableLots", () => {
  it("solo los lotes cuyos resultados fallaron todos y traen documentos", () => {
    const res = [lotResult(1, "sealed"), lotResult(2, "failed"), lotResult(3, "skipped"), lotResult(4, "failed", { docs: [] })];
    expect(retryableLots(res)).toEqual([2]);
  });
  it("un lote re-cortado por peso con una parte sellada no se reintenta entero (duplicaría lo sellado)", () => {
    const res = [lotResult(1, "sealed", { part: 1 }), lotResult(1, "failed", { part: 2 }), lotResult(2, "failed")];
    expect(retryableLots(res)).toEqual([2]);
  });
  it("sin resultados o sin fallos no hay nada que reintentar", () => {
    expect(retryableLots([])).toEqual([]);
    expect(retryableLots([lotResult(1, "sealed")])).toEqual([]);
  });
  it("devuelve los números en orden, sin repetir", () => {
    expect(retryableLots([lotResult(3, "failed"), lotResult(1, "failed"), lotResult(3, "failed", { part: 2 })])).toEqual([1, 3]);
  });
});

describe("withoutSecrets / needsSecret / hasSecret", () => {
  const encrypted = request({ post: { encrypt: { user: "clave-e2e", owner: "otra-clave-e2e", print: true, copy: false, modify: false, annotate: true, assemble: false } } });
  it("quita ambas claves y conserva los permisos", () => {
    const safe = withoutSecrets(encrypted);
    expect(safe.post?.encrypt).toEqual({ print: true, copy: false, modify: false, annotate: true, assemble: false });
    expect(JSON.stringify(safe)).not.toContain("clave-e2e");
  });
  it("sin cifrado devuelve la misma petición y no pide clave", () => {
    const plain = request();
    expect(withoutSecrets(plain)).toBe(plain);
    expect(needsSecret(last(plain))).toBe(false);
  });
  it("con cifrado la clave se vuelve a pedir", () => {
    expect(needsSecret(last(withoutSecrets(encrypted)))).toBe(true);
    expect(hasSecret({ user: "clave-e2e" })).toBe(true);
    expect(hasSecret({ owner: "clave-e2e" })).toBe(true);
    expect(hasSecret({})).toBe(false);
    expect(hasSecret(undefined)).toBe(false);
  });
});

describe("buildRetryRequest", () => {
  it("solo los lotes pedidos, con su número y las reglas y documentos de la petición guardada", () => {
    const r = buildRetryRequest(last(), [2], 1, "reintento-1");
    expect(r.lots.map((l) => l.n)).toEqual([2]);
    expect(r.lots[0].inputs[0].path).toBe("C:/in/d2.pdf");
    expect(r.lots[0].inputs[0].password).toBe("clave-de-origen");
    expect([r.dest, r.template, r.conflict, r.bookmarks]).toEqual(["C:/out", "Lote_{n:3}_de_{total}", "rename", true]);
  });
  it("lleva la identidad del reintento: de qué corrida, qué intento, el total del plan original y su reloj", () => {
    const r = buildRetryRequest(last(), [2], 3, "reintento-3");
    expect(r.runId).toBe("reintento-3");
    expect(r.extras.retry).toEqual({ of: "original", attempt: 3, totalLots: 3, stamp: "2026-12-16T10:30:00-05:00" });
  });
  it("no repite pendientes (constan en el reporte original) y filtra los «excede» a los lotes reintentados", () => {
    const r = buildRetryRequest(last(), [2], 1, "x");
    expect(r.extras.leftOut).toEqual([]);
    expect(r.extras.exceeds).toEqual([2]);
  });
  it("no toca la petición guardada", () => {
    const l = last();
    buildRetryRequest(l, [2], 1, "x");
    expect(l.request.lots).toHaveLength(3);
    expect(l.request.extras.retry).toBeUndefined();
    expect(l.request.extras.leftOut).toHaveLength(1);
  });
  it("con cifrado agrega la clave de AHORA a la petición y no a la guardada", () => {
    const stored = last(withoutSecrets(request({ post: { encrypt: { user: "x", print: true, copy: true, modify: false, annotate: true, assemble: false } } })));
    const r = buildRetryRequest(stored, [2], 1, "x", { user: "clave-e2e" });
    expect(r.post?.encrypt).toMatchObject({ user: "clave-e2e", print: true });
    expect(JSON.stringify(stored)).not.toContain("clave-e2e");
  });
  it("sin cifrado no agrega ningún paso aunque lleguen claves", () => {
    expect(buildRetryRequest(last(), [2], 1, "x", { user: "clave-e2e" }).post).toBeUndefined();
  });
  it("conserva los otros pasos de la petición (verificación, tamaño de página)", () => {
    const r = buildRetryRequest(last(request({ post: { verify: "full" } })), [1], 1, "x");
    expect(r.post).toEqual({ verify: "full" });
  });
});

describe("mergeFinished", () => {
  const original = finished(
    [lotResult(1, "sealed"), lotResult(2, "failed"), lotResult(3, "sealed")],
    { runId: "original", startedAt: "2026-12-16T10:30:00-05:00", reports: { dir: "C:/out", files: [{ kind: "report", path: "C:/out/Reporte_a.csv" }], errors: [] } },
  );
  const retried = finished([lotResult(2, "sealed", { file: "Lote_2.pdf" })], {
    runId: "reintento-1",
    startedAt: "2026-12-16T10:30:00-05:00",
    reports: { dir: "C:/out", files: [{ kind: "report", path: "C:/out/Reporte_a_reintento1.csv" }], errors: [] },
  });

  it("el lote reintentado sustituye al suyo, queda marcado y los demás no cambian", () => {
    const m = mergeFinished(original, retried, 1, 1);
    expect(m.results.map((r) => [r.n, r.status, r.retried ?? false])).toEqual([[1, "sealed", false], [2, "sealed", true], [3, "sealed", false]]);
    expect(m.results[0]).toBe(original.results[0]);
    expect(m.results[2]).toBe(original.results[2]);
  });
  it("dice qué se reintentó y cuántos quedaron sellados", () => {
    expect(mergeFinished(original, retried, 1, 1).retry).toEqual({ attempts: 1, requested: 1, sealed: 1 });
    const again = finished([lotResult(2, "failed")]);
    expect(mergeFinished(original, again, 2, 1).retry).toEqual({ attempts: 2, requested: 1, sealed: 0 });
  });
  it("suma los reportes sin reescribir el original", () => {
    const m = mergeFinished(original, retried, 1, 1);
    expect(m.reports?.files.map((f) => f.path)).toEqual(["C:/out/Reporte_a.csv", "C:/out/Reporte_a_reintento1.csv"]);
    expect(original.reports?.files).toHaveLength(1);
  });
  it("un reintento que falla otra vez deja el lote fallido pero marcado como reintentado", () => {
    const m = mergeFinished(original, finished([lotResult(2, "failed")]), 1, 1);
    expect(m.results[1]).toMatchObject({ n: 2, status: "failed", retried: true });
  });
  it("lo que el reintento no alcanzó (cancelado) sigue como estaba", () => {
    const two = finished([lotResult(1, "failed"), lotResult(2, "failed")]);
    const cancelled = finished([lotResult(1, "sealed")], { cancelled: true });
    const m = mergeFinished(two, cancelled, 1, 2);
    expect(m.results.map((r) => [r.n, r.status])).toEqual([[1, "sealed"], [2, "failed"]]);
    expect(m.cancelled).toBe(true);
    expect(m.retry).toEqual({ attempts: 1, requested: 2, sealed: 1 });
  });
  it("conserva el reloj y la identidad de la corrida y toma el error y los originales del último", () => {
    const m = mergeFinished({ ...original, originals: { mode: "move", dir: "C:/out/Procesados" } }, { ...retried, error: "fallo interno" }, 1, 1);
    expect([m.startedAt, m.runId, m.error]).toEqual(["2026-12-16T10:30:00-05:00", "reintento-1", "fallo interno"]);
    expect(m.originals).toEqual({ mode: "move", dir: "C:/out/Procesados" });
  });
  it("un lote con partes: se sustituye entero y queda ordenado por número y parte", () => {
    const prev = finished([lotResult(1, "failed")]);
    const next = finished([lotResult(1, "sealed", { part: 2 }), lotResult(1, "sealed", { part: 1 })]);
    expect(mergeFinished(prev, next, 1, 1).results.map((r) => r.part)).toEqual([1, 2]);
  });
  it("un intento 5 es el último que el motor acepta", () => {
    expect(MAX_RETRIES).toBe(5);
  });
});
