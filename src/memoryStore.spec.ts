import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ loadStore: vi.fn(), saveStore: vi.fn(), backupStore: vi.fn(), toast: vi.fn() }));
vi.mock("./api", () => ({ api: { loadStore: mocked.loadStore, saveStore: mocked.saveStore, backupStore: mocked.backupStore } }));
vi.mock("sonner", () => ({ toast: { error: mocked.toast } }));

import { resetBackupsForTests } from "./storeBackup";
import { forgetOrder, loadMemory, MAX_REMEMBERED, parseMemory, recalledRanks, rememberOrder, resetMemoryForTests, serializeMemory, withOrder } from "./memoryStore";

beforeEach(() => {
  resetMemoryForTests();
  resetBackupsForTests();
  mocked.backupStore.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocked.loadStore.mockReset().mockResolvedValue(null);
  mocked.saveStore.mockReset().mockResolvedValue(undefined);
  mocked.toast.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("parseMemory: lectura tolerante", () => {
  it("sin archivo, vacío y sin aviso; con algo que no es un objeto, dañado", () => {
    expect(parseMemory(null)).toEqual({ data: { manualOrder: {} }, issue: null });
    expect(parseMemory(undefined).issue).toBeNull();
    expect(parseMemory([1, 2]).issue).toBe("corrupt");
    expect(parseMemory("x").issue).toBe("corrupt");
  });

  it("conserva lo válido y descarta lo ajeno (rank no numérico, negativo o clave absurda) avisando de que se reparó", () => {
    const raw = { schemaVersion: 1, manualOrder: { "c:/a.pdf": 0, "c:/b.pdf": 3, "c:/mal.pdf": "x", "c:/neg.pdf": -1, "c:/nan.pdf": null, [`c:/${"z".repeat(2000)}`]: 4 } };
    const { data, issue } = parseMemory(raw);
    expect(data.manualOrder).toEqual({ "c:/a.pdf": 0, "c:/b.pdf": 3 });
    expect(issue).toBe("repaired");
  });

  it("un manualOrder que no es un objeto se ignora; una versión futura se lee pero se marca para no sobrescribirla", () => {
    expect(parseMemory({ schemaVersion: 1, manualOrder: 7 })).toEqual({ data: { manualOrder: {} }, issue: "repaired" });
    const future = parseMemory({ schemaVersion: 9, manualOrder: { "c:/a.pdf": 1 }, otro: true });
    expect(future.issue).toBe("future");
    expect(future.data.manualOrder).toEqual({ "c:/a.pdf": 1 });
  });

  it("se queda solo con las 5000 más recientes (las últimas del objeto)", () => {
    const manualOrder = Object.fromEntries(Array.from({ length: MAX_REMEMBERED + 10 }, (_, i) => [`c:/f${i}.pdf`, i]));
    const keys = Object.keys(parseMemory({ manualOrder }).data.manualOrder);
    expect(keys).toHaveLength(MAX_REMEMBERED);
    expect(keys[0]).toBe("c:/f10.pdf");
  });

  it("serializa con su versión de esquema y solo rutas y posiciones", () => {
    expect(serializeMemory({ manualOrder: { "c:/a.pdf": 0 } })).toEqual({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 0 } });
  });
});

describe("withOrder: lo último usado va al final (LRU)", () => {
  it("fija el rango de cada ruta por su posición, sin distinguir mayúsculas ni barras, y conserva lo de otras sesiones", () => {
    const next = withOrder({ "c:/otra.pdf": 7, "c:/a.pdf": 9 }, ["C:\\A.pdf", "C:/b.pdf"]);
    expect(next).toEqual({ "c:/otra.pdf": 7, "c:/a.pdf": 0, "c:/b.pdf": 1 });
    expect(Object.keys(next)).toEqual(["c:/otra.pdf", "c:/a.pdf", "c:/b.pdf"]);
  });

  it("al pasar el tope olvida las menos recientes", () => {
    const old = Object.fromEntries(Array.from({ length: MAX_REMEMBERED }, (_, i) => [`c:/old${i}.pdf`, i]));
    const next = withOrder(old, ["c:/nuevo1.pdf", "c:/nuevo2.pdf"]);
    expect(Object.keys(next)).toHaveLength(MAX_REMEMBERED);
    expect(next["c:/old0.pdf"]).toBeUndefined();
    expect(next["c:/old2.pdf"]).toBe(2);
    expect(next["c:/nuevo2.pdf"]).toBe(1);
  });
});

describe("almacén de la memoria", () => {
  it("carga una sola vez y ofrece lo recordado", async () => {
    mocked.loadStore.mockResolvedValue({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 2 } });
    expect(await recalledRanks()).toEqual({ "c:/a.pdf": 2 });
    await loadMemory();
    expect(mocked.loadStore).toHaveBeenCalledTimes(1);
    expect(mocked.loadStore).toHaveBeenCalledWith("memory");
  });

  it("un archivo ilegible arranca vacío (no lanza) y se podrá sobrescribir al olvidar", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    expect(await recalledRanks()).toEqual({});
    forgetOrder();
    await vi.waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("memory", { schemaVersion: 1, manualOrder: {} }));
    expect(mocked.backupStore).toHaveBeenCalledWith("memory");
    expect(mocked.backupStore.mock.invocationCallOrder[0]).toBeLessThan(mocked.saveStore.mock.invocationCallOrder[0]);
    expect(String(mocked.toast.mock.calls[0][0])).toContain("dañado");
  });

  it("si la copia de seguridad falla no pisa el archivo ilegible y avisa", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    mocked.backupStore.mockRejectedValue("disco lleno");
    await recalledRanks();
    mocked.toast.mockClear();
    forgetOrder();
    await vi.waitFor(() => expect(mocked.toast).toHaveBeenCalled());
    expect(String(mocked.toast.mock.calls[0][0])).toContain("disco lleno");
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("recordar guarda el almacén entero; los guardados van en cola y mantienen el orden", async () => {
    await rememberOrder(["C:/in/b.pdf", "C:/in/a.pdf"]);
    await rememberOrder(["C:/in/a.pdf", "C:/in/b.pdf"]);
    await vi.waitFor(() => expect(mocked.saveStore).toHaveBeenCalledTimes(2));
    expect(mocked.saveStore.mock.calls[0][1]).toEqual({ schemaVersion: 1, manualOrder: { "c:/in/b.pdf": 0, "c:/in/a.pdf": 1 } });
    expect(mocked.saveStore.mock.calls[1][1]).toEqual({ schemaVersion: 1, manualOrder: { "c:/in/a.pdf": 0, "c:/in/b.pdf": 1 } });
  });

  it("una lista vacía no guarda nada", async () => {
    await rememberOrder([]);
    expect(mocked.saveStore).not.toHaveBeenCalled();
  });

  it("si guardar falla solo avisa", async () => {
    mocked.saveStore.mockRejectedValue("sin permiso");
    await rememberOrder(["C:/in/a.pdf"]);
    await vi.waitFor(() => expect(mocked.toast).toHaveBeenCalled());
    expect(String(mocked.toast.mock.calls[0][0])).toContain("sin permiso");
  });

  it("una memoria de una versión futura se lee pero no se sobrescribe ni se olvida", async () => {
    mocked.loadStore.mockResolvedValue({ schemaVersion: 9, manualOrder: { "c:/a.pdf": 1 } });
    await rememberOrder(["C:/in/b.pdf"]);
    forgetOrder();
    await Promise.resolve();
    expect(mocked.saveStore).not.toHaveBeenCalled();
    expect(await recalledRanks()).toMatchObject({ "c:/a.pdf": 1 });
  });

  it("olvidar vacía la memoria y deja el almacén vacío", async () => {
    await rememberOrder(["C:/in/a.pdf"]);
    forgetOrder();
    await vi.waitFor(() => expect(mocked.saveStore).toHaveBeenCalledTimes(2));
    expect(mocked.saveStore).toHaveBeenLastCalledWith("memory", { schemaVersion: 1, manualOrder: {} });
    expect(await recalledRanks()).toEqual({});
  });
});
