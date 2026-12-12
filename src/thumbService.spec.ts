import { describe, expect, it, vi } from "vitest";
import { createThumbService, thumbKey, type ThumbRequest } from "./thumbService";

const req = (path: string, extra: Partial<ThumbRequest> = {}): ThumbRequest => ({ path, width: 240, size: 100, modified: 5, ...extra });
const bytes = (n = 3) => new Uint8Array(n).buffer;

/** Servicio con un cargador controlado a mano: cada llamada queda pendiente hasta resolverla. */
function harness(opts: { concurrency?: number; maxCached?: number } = {}) {
  const pending: { req: ThumbRequest; ok: (b: ArrayBuffer) => void; fail: (e: unknown) => void }[] = [];
  const fetcher = vi.fn((r: ThumbRequest) => new Promise<ArrayBuffer>((ok, fail) => pending.push({ req: r, ok, fail })));
  let n = 0;
  const revoked: string[] = [];
  const service = createThumbService(fetcher, { ...opts, makeUrl: () => `blob:${++n}`, revokeUrl: (u) => revoked.push(u) });
  const settle = () => new Promise<void>((r) => setTimeout(r, 0));
  return { service, fetcher, pending, revoked, settle };
}

describe("thumbKey", () => {
  it("depende de ruta, ancho, tamaño, fecha y de si hay contraseña, pero no de la contraseña", () => {
    const k = thumbKey(req("a"));
    expect(thumbKey(req("a"))).toBe(k);
    for (const o of [req("b"), req("a", { width: 120 }), req("a", { size: 1 }), req("a", { modified: 9 }), req("a", { password: "x" })]) {
      expect(thumbKey(o)).not.toBe(k);
    }
    expect(thumbKey(req("a", { password: "uno" }))).toBe(thumbKey(req("a", { password: "otra" })));
    expect(thumbKey(req("a", { password: "secreto" }))).not.toContain("secreto");
  });
});

describe("cola de miniaturas", () => {
  it("atiende como mucho `concurrency` a la vez y el resto espera su turno", async () => {
    const h = harness({ concurrency: 2 });
    const reqs = ["a", "b", "c", "d"].map((p) => h.service.request(req(p)));
    expect(h.fetcher).toHaveBeenCalledTimes(2);
    h.pending[0].ok(bytes());
    await reqs[0].promise;
    await h.settle();
    expect(h.fetcher).toHaveBeenCalledTimes(3);
    h.pending[1].ok(bytes());
    h.pending[2].ok(bytes());
    await Promise.all([reqs[1].promise, reqs[2].promise]);
    await h.settle();
    expect(h.fetcher).toHaveBeenCalledTimes(4);
    h.pending[3].ok(bytes());
    await expect(reqs[3].promise).resolves.toMatch(/^blob:/);
  });

  it("cancelar una petición que aún espera en la cola evita llamar al motor", async () => {
    const h = harness({ concurrency: 1 });
    const first = h.service.request(req("a"));
    const second = h.service.request(req("b"));
    const third = h.service.request(req("c"));
    second.cancel();
    await expect(second.promise).rejects.toMatchObject({ cancelled: true });
    h.pending[0].ok(bytes());
    await first.promise;
    await h.settle();
    expect(h.fetcher.mock.calls.map((c) => c[0].path)).toEqual(["a", "c"]);
    h.pending[1].ok(bytes());
    await third.promise;
  });

  it("repetir una petición ya resuelta sale de la memoria sin llamar otra vez", async () => {
    const h = harness();
    const a = h.service.request(req("a"));
    h.pending[0].ok(bytes());
    const url = await a.promise;
    const again = h.service.request(req("a"));
    await expect(again.promise).resolves.toBe(url);
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });

  it("dos peticiones iguales a la vez comparten una sola llamada y cancelar una no cancela la otra", async () => {
    const h = harness({ concurrency: 1 });
    h.service.request(req("x"));
    const a = h.service.request(req("a"));
    const b = h.service.request(req("a"));
    a.cancel();
    h.pending[0].ok(bytes());
    await h.settle();
    h.pending[1].ok(bytes());
    await expect(b.promise).resolves.toMatch(/^blob:/);
    expect(h.fetcher).toHaveBeenCalledTimes(2);
    await expect(a.promise).rejects.toMatchObject({ cancelled: true });
  });

  it("un fallo se informa, no tumba la cola y se recuerda para no insistir", async () => {
    const h = harness({ concurrency: 1 });
    const bad = h.service.request(req("roto"));
    const good = h.service.request(req("bueno"));
    h.pending[0].fail("PDF dañado: formato inválido");
    await expect(bad.promise).rejects.toMatchObject({ cancelled: false, message: expect.stringContaining("dañado") });
    await h.settle();
    h.pending[1].ok(bytes());
    await expect(good.promise).resolves.toMatch(/^blob:/);
    await expect(h.service.request(req("roto")).promise).rejects.toBeTruthy();
    expect(h.fetcher).toHaveBeenCalledTimes(2);
    // Si el archivo cambia (otra fecha) se vuelve a intentar.
    h.service.request(req("roto", { modified: 99 }));
    expect(h.fetcher).toHaveBeenCalledTimes(3);
  });

  it("la memoria es limitada: lo más antiguo se libera", async () => {
    const h = harness({ maxCached: 2 });
    const urls: string[] = [];
    for (const p of ["a", "b", "c"]) {
      const r = h.service.request(req(p));
      h.pending[h.pending.length - 1].ok(bytes());
      urls.push(await r.promise);
    }
    expect(h.revoked).toEqual([urls[0]]);
    const again = h.service.request(req("a"));
    expect(h.fetcher).toHaveBeenCalledTimes(4);
    h.pending[3].ok(bytes());
    await again.promise;
  });

  it("un cargador que lanza de inmediato (sin motor) se trata como un fallo más", async () => {
    const service = createThumbService(
      () => {
        throw new TypeError("api.thumbnail is not a function");
      },
      { makeUrl: () => "blob:x" },
    );
    await expect(service.request(req("a")).promise).rejects.toMatchObject({ cancelled: false, message: expect.stringContaining("not a function") });
    await expect(service.request(req("b")).promise).rejects.toMatchObject({ cancelled: false });
  });

  it("la contraseña llega al cargador pero no a la clave", async () => {
    const h = harness();
    h.service.request(req("a", { password: "secreto" }));
    expect(h.fetcher.mock.calls[0][0].password).toBe("secreto");
  });
});

describe("prioridad y memoria de la cola (rejilla virtualizada)", () => {
  it("atiende antes lo de menor prioridad y respeta el orden de llegada entre iguales", async () => {
    const h = harness({ concurrency: 1 });
    h.service.request(req("primero")); // ya empezó
    h.service.request(req("lejos", { priority: 900 }));
    h.service.request(req("cerca", { priority: 10 }));
    h.service.request(req("cerca2", { priority: 10 }));
    h.pending[0].ok(bytes());
    await h.settle();
    h.pending[1].ok(bytes());
    await h.settle();
    h.pending[2].ok(bytes());
    await h.settle();
    expect(h.fetcher.mock.calls.map((c) => c[0].path)).toEqual(["primero", "cerca", "cerca2", "lejos"]);
  });

  it("repetir una petición en cola con mejor prioridad la adelanta", async () => {
    const h = harness({ concurrency: 1 });
    h.service.request(req("a"));
    h.service.request(req("b", { priority: 500 }));
    h.service.request(req("c", { priority: 400 }));
    h.service.request(req("b", { priority: 1 }));
    h.pending[0].ok(bytes());
    await h.settle();
    expect(h.fetcher.mock.calls[1][0].path).toBe("b");
  });

  it("al desplazar rápido, lo que sale de vista antes de empezar se cancela y no llega al motor", async () => {
    const h = harness({ concurrency: 1 });
    h.service.request(req("a"));
    const hs = ["b", "c", "d"].map((p) => h.service.request(req(p)));
    hs.forEach((x) => x.cancel());
    h.pending[0].ok(bytes());
    await h.settle();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });

  it("maxCached configurable: la más antigua se libera", async () => {
    const h = harness({ concurrency: 1, maxCached: 2 });
    for (const p of ["a", "b", "c"]) {
      const r = h.service.request(req(p));
      h.pending.at(-1)!.ok(bytes());
      await r.promise;
      await h.settle();
    }
    expect(h.revoked).toEqual(["blob:1"]);
  });
});
