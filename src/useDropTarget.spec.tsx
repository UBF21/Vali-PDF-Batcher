// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDropTarget } from "./useDropTarget";

type DragEvent = { payload: { type: "enter" | "over" | "leave" | "drop"; paths: string[] } };
const hoisted = vi.hoisted(() => ({ register: vi.fn(), current: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => hoisted.current() }));

beforeEach(() => {
  hoisted.register.mockReset();
  hoisted.current.mockReset().mockReturnValue({ onDragDropEvent: hoisted.register });
});
afterEach(cleanup);

describe("useDropTarget", () => {
  it("entrega las rutas soltadas y refleja el arrastre encima", async () => {
    let cb: (e: DragEvent) => void = () => undefined;
    hoisted.register.mockImplementation(async (f: typeof cb) => {
      cb = f;
      return () => undefined;
    });
    const onPaths = vi.fn();
    const { result } = renderHook(() => useDropTarget(onPaths));
    await waitFor(() => expect(hoisted.register).toHaveBeenCalled());
    await Promise.resolve();
    cb({ payload: { type: "drop", paths: ["c:/a.pdf"] } });
    expect(onPaths).toHaveBeenCalledWith(["c:/a.pdf"]);
    expect(result.current).toBe(false);
  });

  it("si no se puede registrar el arrastrar y soltar registra el error real en la consola", async () => {
    const failure = new Error("sin ventana");
    hoisted.register.mockRejectedValue(failure);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderHook(() => useDropTarget(vi.fn()));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0]).toContain(failure);
    spy.mockRestore();
  });

  it("fuera de una ventana Tauri (el registro lanza al instante) no registra ningún error", () => {
    hoisted.current.mockImplementation(() => {
      throw new Error("sin Tauri");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useDropTarget(vi.fn()))).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
