// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { destroyWindow, onCloseRequested, onTrayExitRequested } from "./api";
import { CLOSE_WAIT_MS, useCloseGuard } from "./closeGuard";

vi.mock("./api", () => ({ onCloseRequested: vi.fn(), onTrayExitRequested: vi.fn(), destroyWindow: vi.fn() }));

let request: () => boolean;
let trayExit: () => void;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.mocked(onCloseRequested).mockImplementation(async (cb) => {
    request = cb;
    return () => undefined;
  });
  vi.mocked(onTrayExitRequested).mockImplementation(async (cb) => {
    trayExit = cb;
    return () => undefined;
  });
  vi.mocked(destroyWindow).mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

async function mount(running: boolean, hide = false, watching = false) {
  const cancel = vi.fn().mockResolvedValue(true);
  const h = renderHook(({ r }) => useCloseGuard(r, cancel, hide, watching), { initialProps: { r: running } });
  await act(async () => {});
  return { ...h, cancel };
}

describe("useCloseGuard", () => {
  it("sin unión en curso el cierre sigue su camino", async () => {
    const { result } = await mount(false);
    let blocked = true;
    act(() => void (blocked = request()));
    expect(blocked).toBe(false);
    expect(result.current.asking).toBe(false);
  });

  it("durante una unión el cierre se detiene y se pregunta", async () => {
    const { result } = await mount(true);
    let blocked = false;
    act(() => void (blocked = request()));
    expect(blocked).toBe(true);
    expect(result.current.asking).toBe(true);
    expect(destroyWindow).not.toHaveBeenCalled();
  });

  it("con la bandeja activa la X no se pregunta ni se destruye: Rust oculta la ventana y la unión sigue", async () => {
    for (const running of [false, true]) {
      const { result, cancel } = await mount(running, true);
      let blocked = false;
      act(() => void (blocked = request()));
      expect(blocked).toBe(true);
      expect(result.current.asking).toBe(false);
      expect(cancel).not.toHaveBeenCalled();
      expect(destroyWindow).not.toHaveBeenCalled();
    }
  });

  it("«Salir» de la bandeja con una unión en curso abre la misma pregunta de cierre, sin cerrar", async () => {
    const { result } = await mount(true, true);
    act(() => trayExit());
    expect(result.current.asking).toBe(true);
    expect(destroyWindow).not.toHaveBeenCalled();
  });

  it("«Salir» de la bandeja cuando la unión ya terminó cierra sin preguntar", async () => {
    const { result } = await mount(false, true);
    act(() => trayExit());
    expect(result.current.asking).toBe(false);
    expect(destroyWindow).toHaveBeenCalledTimes(1);
  });

  it("«Seguir uniendo» cierra la pregunta y no cancela nada", async () => {
    const { result, cancel } = await mount(true);
    act(() => void request());
    act(() => result.current.keepRunning());
    expect(result.current.asking).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    expect(destroyWindow).not.toHaveBeenCalled();
  });

  it("«Cancelar y cerrar» cancela, espera a que la unión pare y cierra", async () => {
    const { result, rerender, cancel } = await mount(true);
    act(() => void request());
    await act(async () => void (await result.current.cancelAndClose()));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(destroyWindow).not.toHaveBeenCalled();
    rerender({ r: false });
    expect(destroyWindow).toHaveBeenCalledTimes(1);
  });

  it("si la unión no para a tiempo, cierra igualmente tras la espera máxima", async () => {
    const { result } = await mount(true);
    act(() => void request());
    await act(async () => void (await result.current.cancelAndClose()));
    act(() => void vi.advanceTimersByTime(CLOSE_WAIT_MS - 1));
    expect(destroyWindow).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(destroyWindow).toHaveBeenCalledTimes(1);
  });

  it("con la carpeta vigilada activa también pregunta, y al confirmar la detiene y cierra en seguida (spec G §4)", async () => {
    const { result, cancel } = await mount(false, false, true);
    let blocked = false;
    act(() => void (blocked = request()));
    expect(blocked).toBe(true);
    expect(result.current.asking).toBe(true);
    await act(async () => void (await result.current.cancelAndClose()));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(destroyWindow).toHaveBeenCalledTimes(1);
  });

  it("«Salir» de la bandeja con la vigilancia activa pregunta antes", async () => {
    const { result } = await mount(false, false, true);
    act(() => trayExit());
    expect(result.current.asking).toBe(true);
    expect(destroyWindow).not.toHaveBeenCalled();
  });
});
