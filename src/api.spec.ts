import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { listen } from "@tauri-apps/api/event";
import { api, onLaunchRequest } from "./api";

describe("argumentos de lanzamiento (spec E)", () => {
  beforeEach(() => invoke.mockClear());

  it("takeLaunchRequest consume la solicitud del motor y onLaunchRequest escucha «launch-request» sin datos", async () => {
    const req = { paths: ["C:/a.pdf"], dest: null, profile: null, ignored: [], notices: [] };
    invoke.mockResolvedValueOnce(req);
    expect(await api.takeLaunchRequest()).toEqual(req);
    expect(invoke.mock.calls).toEqual([["take_launch_request"]]);
    const cb = vi.fn();
    vi.mocked(listen).mockResolvedValueOnce(() => undefined);
    await onLaunchRequest(cb);
    const [event, handler] = vi.mocked(listen).mock.calls[0]!;
    expect(event).toBe("launch-request");
    (handler as (e: unknown) => void)({ payload: null });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe("abrir y mostrar", () => {
  beforeEach(() => invoke.mockClear());

  it("solo usa los comandos validados del motor (la interfaz no llama al plugin opener)", async () => {
    await api.openDocument("C:/a/b.pdf");
    await api.openPath("C:/a");
    await api.revealPath("C:/a/b.pdf");
    expect(invoke.mock.calls).toEqual([
      ["open_document", { path: "C:/a/b.pdf" }],
      ["open_folder", { path: "C:/a" }],
      ["reveal_in_folder", { path: "C:/a/b.pdf" }],
    ]);
    expect(invoke.mock.calls.some(([cmd]) => String(cmd).startsWith("plugin:opener"))).toBe(false);
  });

  it("propaga el mensaje de rechazo del motor", async () => {
    invoke.mockRejectedValueOnce("Solo se pueden abrir PDF locales");
    await expect(api.openDocument("C:/a/x.exe")).rejects.toBe("Solo se pueden abrir PDF locales");
  });
});

describe("tamaños de página", () => {
  beforeEach(() => invoke.mockClear());

  it("pageSizes llama a page_sizes con la contraseña (o null) y devuelve los tamaños tal cual", async () => {
    invoke.mockResolvedValueOnce([[595.28, 841.89]]);
    expect(await api.pageSizes("C:/a/b.pdf", "clave")).toEqual([[595.28, 841.89]]);
    await api.pageSizes("C:/a/c.pdf");
    expect(invoke.mock.calls).toEqual([
      ["page_sizes", { path: "C:/a/b.pdf", password: "clave" }],
      ["page_sizes", { path: "C:/a/c.pdf", password: null }],
    ]);
  });
});

describe("almacenes JSON", () => {
  beforeEach(() => invoke.mockClear());

  it("la memoria del orden manual usa el almacén «memory» con los comandos de siempre", async () => {
    invoke.mockResolvedValueOnce({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 0 } });
    expect(await api.loadStore("memory")).toEqual({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 0 } });
    await api.saveStore("memory", { schemaVersion: 1, manualOrder: {} });
    expect(invoke.mock.calls).toEqual([
      ["load_store", { name: "memory" }],
      ["save_store", { name: "memory", data: { schemaVersion: 1, manualOrder: {} } }],
    ]);
  });
});
