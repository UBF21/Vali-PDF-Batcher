import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ backupStore: vi.fn(), error: vi.fn() }));
vi.mock("./api", () => ({ api: { backupStore: m.backupStore } }));
vi.mock("sonner", () => ({ toast: { error: m.error } }));

import { guardedSave, needsBackup, reportLoadFailure, resetBackupsForTests } from "./storeBackup";

beforeEach(() => {
  m.backupStore.mockReset().mockResolvedValue(undefined);
  m.error.mockReset();
  resetBackupsForTests();
});

describe("storeBackup", () => {
  it("solo los almacenes dañados o reparados piden copia", () => {
    expect([null, "future", "corrupt", "repaired"].map((i) => needsBackup(i as never))).toEqual([false, false, true, true]);
  });

  it("sin problema guarda directamente, sin copia", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await guardedSave("profiles", null, save);
    expect(m.backupStore).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("con un almacén dañado hace la copia ANTES de guardar y solo una vez", async () => {
    const order: string[] = [];
    m.backupStore.mockImplementation(async () => void order.push("copia"));
    const save = vi.fn(async () => void order.push("guardado"));
    await Promise.all([guardedSave("profiles", "corrupt", save), guardedSave("profiles", "corrupt", save)]);
    await guardedSave("profiles", "repaired", save);
    expect(order).toEqual(["copia", "guardado", "guardado", "guardado"]);
    expect(m.backupStore).toHaveBeenCalledTimes(1);
    expect(m.backupStore).toHaveBeenCalledWith("profiles");
  });

  it("si la copia falla NO guarda y la siguiente edición lo reintenta", async () => {
    m.backupStore.mockRejectedValueOnce("sin permiso");
    const save = vi.fn().mockResolvedValue(undefined);
    await expect(guardedSave("history", "corrupt", save)).rejects.toBe("sin permiso");
    expect(save).not.toHaveBeenCalled();
    await guardedSave("history", "corrupt", save);
    expect(m.backupStore).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("cada almacén tiene su propia copia", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await guardedSave("history", "corrupt", save);
    await guardedSave("watch", "corrupt", save);
    expect(m.backupStore.mock.calls).toEqual([["history"], ["watch"]]);
  });

  it("un fallo de lectura queda en la consola y en un aviso con el error real", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportLoadFailure("los perfiles", "archivo bloqueado");
    expect(spy).toHaveBeenCalled();
    expect(String(m.error.mock.calls[0][0])).toContain("archivo bloqueado");
    spy.mockRestore();
  });
});
