import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ loadStore: vi.fn(), saveStore: vi.fn(), backupStore: vi.fn() }));
vi.mock("../api", () => ({ api: store }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { resetBackupsForTests } from "../storeBackup";
import { DEFAULT_WATCH_CONFIG, MAX_LOG, MAX_PROCESSED, ignoreList, loadWatch, parseWatch, peekWatch, resetWatchForTests, sanitizeConfig, serializeWatch, updateWatch, withLog, withPending, withProcessed } from "./watchStore";
import type { WatchLogEntry } from "./types";

const key = (n: number) => ({ path: `C:\\entrada\\f${n}.pdf`, size: n, mtime: 1_700_000_000 + n });
const row = (n: number): WatchLogEntry => ({ at: n, pdfs: 3, lots: 1, result: "ok", runId: `r${n}`, dest: "C:\\salida" });

describe("watch.json: lectura tolerante", () => {
  it("sin archivo: configuración por defecto (subcarpetas según Ajustes) y nada procesado", () => {
    const { data, issue } = parseWatch(null, false);
    expect(issue).toBeNull();
    expect(data.config).toEqual({ ...DEFAULT_WATCH_CONFIG, recursive: false });
    expect(data.processed).toEqual([]);
  });

  it("los valores fuera de rango vuelven a los de fábrica campo a campo", () => {
    const c = sanitizeConfig({ folder: "C:\\entrada", quietSecs: 4, minDocs: 1001, maxWaitMins: -1, notify: "si", profileId: 7, dest: 3 });
    expect(c).toEqual({ ...DEFAULT_WATCH_CONFIG, folder: "C:\\entrada" });
    expect(sanitizeConfig({ quietSecs: 600, minDocs: 1, maxWaitMins: 0 })).toMatchObject({ quietSecs: 600, minDocs: 1, maxWaitMins: 0 });
    expect(sanitizeConfig({ quietSecs: 5.5 }).quietSecs).toBe(30);
  });

  it("descarta huellas, pendientes y filas rotas y lo marca como reparado", () => {
    const raw = {
      schemaVersion: 1,
      config: {},
      processed: [key(1), { path: "", size: 1, mtime: 1 }, { path: "C:\\a.pdf", size: -1, mtime: 1 }, "x"],
      pending: [{ ...key(2), name: "f2.pdf", status: "needsPassword" }, { ...key(3), name: "x", status: "inventado" }],
      log: [row(1), { ...row(2), result: "raro" }],
    };
    const { data, issue } = parseWatch(raw);
    expect(issue).toBe("repaired");
    expect(data.processed).toEqual([key(1)]);
    expect(data.pending.map((p) => p.name)).toEqual(["f2.pdf"]);
    expect(data.log).toEqual([row(1)]);
  });

  it("un archivo ilegible arranca vacío y uno de una versión futura se lee pero se marca", () => {
    expect(parseWatch("basura").issue).toBe("corrupt");
    expect(parseWatch([1, 2]).issue).toBe("corrupt");
    const future = parseWatch({ schemaVersion: 99, config: { folder: "C:\\x" } });
    expect(future.issue).toBe("future");
    expect(future.data.config.folder).toBe("C:\\x");
  });

  it("al guardar va versionado y sin campos ajenos ni contraseñas", () => {
    const out = serializeWatch({ config: { ...DEFAULT_WATCH_CONFIG, password: "clave-e2e" } as never, processed: [key(1)], pending: [], log: [] });
    expect(out.schemaVersion).toBe(1);
    expect(JSON.stringify(out)).not.toContain("clave-e2e");
    expect(parseWatch(out).data.processed).toEqual([key(1)]);
  });
});

describe("listas con tope", () => {
  it("las huellas son LRU con tope de 5 000 y una repetida pasa al final sin duplicarse", () => {
    const many = Array.from({ length: MAX_PROCESSED }, (_, i) => key(i));
    const next = withProcessed(many, [key(MAX_PROCESSED)]);
    expect(next).toHaveLength(MAX_PROCESSED);
    expect(next[0]).toEqual(key(1));
    expect(next.at(-1)).toEqual(key(MAX_PROCESSED));
    const again = withProcessed([key(1), key(2)], [{ ...key(1), path: "c:/ENTRADA/f1.pdf" }]);
    expect(again.map((k) => k.size)).toEqual([2, 1]);
  });

  it("el registro guarda las últimas 20 y los pendientes se sustituyen por ruta", () => {
    let log: WatchLogEntry[] = [];
    for (let i = 0; i < 25; i++) log = withLog(log, row(i));
    expect(log).toHaveLength(MAX_LOG);
    expect(log[0].at).toBe(5);
    const p = withPending([{ ...key(1), name: "a", status: "corrupt" }], [{ ...key(1), size: 9, name: "a", status: "needsPassword" }]);
    expect(p).toEqual([{ ...key(1), size: 9, name: "a", status: "needsPassword" }]);
  });

  it("se ignora lo procesado y lo pendiente", () => {
    const pending = [{ ...key(2), name: "f2.pdf", status: "needsPassword" as const }];
    expect(ignoreList({ config: DEFAULT_WATCH_CONFIG, processed: [key(1)], pending, log: [] })).toEqual([key(1), key(2)]);
  });
});

describe("estado compartido de watch.json", () => {
  beforeEach(() => {
    resetWatchForTests();
    resetBackupsForTests();
    store.backupStore.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    store.loadStore.mockReset();
    store.saveStore.mockReset().mockResolvedValue(undefined);
  });

  it("carga una sola vez y guarda cada cambio versionado en el almacén «watch»", async () => {
    store.loadStore.mockResolvedValue({ schemaVersion: 1, config: { folder: "C:\e" } });
    await Promise.all([loadWatch(), loadWatch()]);
    expect(store.loadStore).toHaveBeenCalledTimes(1);
    expect(store.loadStore).toHaveBeenCalledWith("watch");
    updateWatch((d) => ({ ...d, processed: [key(1)] }));
    await vi.waitFor(() => expect(store.saveStore).toHaveBeenCalledTimes(1));
    const [name, data] = store.saveStore.mock.calls[0];
    expect(name).toBe("watch");
    expect(data).toMatchObject({ schemaVersion: 1, processed: [key(1)], config: { folder: "C:\e" } });
    expect(peekWatch().processed).toEqual([key(1)]);
  });

  it("un almacén ilegible se copia antes del primer guardado y, si la copia falla, no se pisa", async () => {
    store.loadStore.mockRejectedValue("bloqueado por el antivirus");
    await loadWatch();
    updateWatch((d) => ({ ...d, log: [row(1)] }));
    await vi.waitFor(() => expect(store.saveStore).toHaveBeenCalledTimes(1));
    expect(store.backupStore).toHaveBeenCalledWith("watch");
    expect(store.backupStore.mock.invocationCallOrder[0]).toBeLessThan(store.saveStore.mock.invocationCallOrder[0]);
    resetWatchForTests();
    resetBackupsForTests();
    store.saveStore.mockClear();
    store.backupStore.mockRejectedValue("disco lleno");
    await loadWatch();
    updateWatch((d) => ({ ...d, log: [row(2)] }));
    await vi.waitFor(() => expect(store.backupStore).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(store.saveStore).not.toHaveBeenCalled();
  });

  it("un almacén ilegible arranca vacío y uno futuro no se sobrescribe", async () => {
    store.loadStore.mockRejectedValue(new Error("dañado"));
    await loadWatch(false);
    expect(peekWatch().config.recursive).toBe(false);
    resetWatchForTests();
    store.loadStore.mockResolvedValue({ schemaVersion: 9 });
    await loadWatch();
    updateWatch((d) => ({ ...d, log: [row(1)] }));
    await Promise.resolve();
    expect(store.saveStore).not.toHaveBeenCalled();
  });
});
