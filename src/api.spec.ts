import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { api } from "./api";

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
