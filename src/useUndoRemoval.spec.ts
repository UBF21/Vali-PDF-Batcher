// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreInOrder, type RemovalSnapshot } from "./hooks";
import { isUndoKey, typingInField, UNDO_MS, useUndoRemoval } from "./useUndoRemoval";

vi.mock("sonner", () => {
  const t = Object.assign(vi.fn(() => "toast-1"), { dismiss: vi.fn(), info: vi.fn(), success: vi.fn(), error: vi.fn() });
  return { toast: t };
});

const snap = (removed: string[]): RemovalSnapshot => ({ before: ["a", "b", "c", "d"], removed, passwords: {} });

function setup(phase: "idle" | "running" | "finished" = "idle", snapshot: RemovalSnapshot | null = snap(["b", "c"])) {
  const batch = {
    removeWithUndo: vi.fn(() => snapshot),
    restorePaths: vi.fn(),
    phase,
    duplicatePaths: ["d"],
    // La lista tras quitar: la instantánea de prueba quita «b» y «c» de [a, b, c, d].
    paths: ["a", "d"],
  };
  const h = renderHook((p: { b: typeof batch }) => useUndoRemoval(p.b), { initialProps: { b: batch } });
  return { batch, h };
}
const ctrlZ = (target: Element | Window = window) => {
  const e = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
  (target === window ? window : target).dispatchEvent(e);
  return e;
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("restoreInOrder", () => {
  it("devuelve lo quitado a su posición original", () => {
    expect(restoreInOrder(["a", "b", "c", "d"], ["b", "c"], ["a", "d"])).toEqual(["a", "b", "c", "d"]);
  });
  it("no pisa lo agregado después, que queda al final", () => {
    expect(restoreInOrder(["a", "b", "c"], ["b"], ["a", "c", "n"])).toEqual(["a", "b", "c", "n"]);
  });
  it("lo que se quitó después de este quitado no reaparece", () => {
    expect(restoreInOrder(["a", "b", "c"], ["b"], ["c"])).toEqual(["b", "c"]);
  });
});

describe("teclas", () => {
  it("Ctrl+Z / Cmd+Z a secas sí; con Shift o Alt no", () => {
    const k = (init: KeyboardEventInit) => isUndoKey(new KeyboardEvent("keydown", init));
    expect(k({ key: "z", ctrlKey: true })).toBe(true);
    expect(k({ key: "Z", metaKey: true })).toBe(true);
    expect(k({ key: "z", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(k({ key: "z" })).toBe(false);
  });
  it("en un campo de texto Ctrl+Z es del campo", () => {
    expect(typingInField(document.createElement("input"))).toBe(true);
    expect(typingInField(document.createElement("textarea"))).toBe(true);
    expect(typingInField(document.createElement("button"))).toBe(false);
    expect(typingInField(null)).toBe(false);
  });
});

describe("useUndoRemoval: invalidación por otra edición de la lista (spec 4)", () => {
  it("añadir un documento después de quitar descarta el aviso y Ctrl+Z ya no restaura", () => {
    const { batch, h } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    h.rerender({ b: { ...batch, paths: ["a", "d", "nuevo"] } });
    expect(toast.dismiss).toHaveBeenCalledWith("toast-1");
    ctrlZ();
    expect(batch.restorePaths).not.toHaveBeenCalled();
  });
  it("la misma lista (otra referencia) no invalida; quitar otro más sí", () => {
    const { batch, h } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    h.rerender({ b: { ...batch, paths: ["a", "d"] } });
    expect(toast.dismiss).not.toHaveBeenCalled();
    h.rerender({ b: { ...batch, paths: ["a"] } });
    expect(toast.dismiss).toHaveBeenCalled();
  });
  it("reordenar invalida", () => {
    const { batch, h } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    h.rerender({ b: { ...batch, paths: ["d", "a"] } });
    ctrlZ();
    expect(batch.restorePaths).not.toHaveBeenCalled();
  });
  it("con nombre, el aviso dice cuál se quitó", async () => {
    const { h } = setup("idle", snap(["b"]));
    act(() => void h.result.current.remove(["b"], "b.pdf"));
    expect(vi.mocked(toast).mock.calls[0]?.[0]).toBe("Se quitó «b.pdf» de la lista.");
  });
});

describe("useUndoRemoval", () => {
  it("quitar muestra el aviso con «Deshacer» durante 10 s", () => {
    const { h } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    expect(toast).toHaveBeenCalledWith("Se quitaron 2 documentos de la lista.", expect.objectContaining({ duration: UNDO_MS, action: expect.objectContaining({ label: "Deshacer" }) }));
  });

  it("no avisa si no había nada que quitar", () => {
    const { h } = setup("idle", null);
    expect(h.result.current.remove(["zz"])).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("el botón del aviso restaura lo quitado", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    const opts = vi.mocked(toast).mock.calls[0]![1] as unknown as { action: { onClick: () => void } };
    act(() => opts.action.onClick());
    expect(batch.restorePaths).toHaveBeenCalledWith(snap(["b", "c"]));
    expect(toast.success).toHaveBeenCalledWith("Se restauraron 2 documentos.", expect.anything());
  });

  it("Ctrl+Z restaura una sola vez", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    act(() => void ctrlZ());
    act(() => void ctrlZ());
    expect(batch.restorePaths).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+Z sin nada que deshacer no hace nada ni se traga la tecla", () => {
    const { batch } = setup();
    const e = ctrlZ();
    expect(e.defaultPrevented).toBe(false);
    expect(batch.restorePaths).not.toHaveBeenCalled();
  });

  it("Ctrl+Z dentro de un campo de texto se deja al campo", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b"]));
    const input = document.body.appendChild(document.createElement("input"));
    const e = ctrlZ(input);
    expect(e.defaultPrevented).toBe(false);
    expect(batch.restorePaths).not.toHaveBeenCalled();
    input.remove();
  });

  it("un quitado nuevo reemplaza al anterior (y cierra su aviso)", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b"]));
    act(() => void h.result.current.remove(["c"]));
    expect(toast.dismiss).toHaveBeenCalledWith("toast-1");
    act(() => void ctrlZ());
    expect(batch.restorePaths).toHaveBeenCalledTimes(1);
  });

  it("si empieza una unión, ya no se puede deshacer y el aviso se cierra", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    h.rerender({ b: { ...batch, phase: "running" } });
    expect(toast.dismiss).toHaveBeenCalled();
    act(() => void ctrlZ());
    expect(batch.restorePaths).not.toHaveBeenCalled();
  });

  it("al pasar los 10 s el aviso se cierra y Ctrl+Z ya no hace nada", () => {
    const { h, batch } = setup();
    act(() => void h.result.current.remove(["b", "c"]));
    const opts = vi.mocked(toast).mock.calls[0]![1] as unknown as { onAutoClose: () => void };
    act(() => opts.onAutoClose());
    act(() => void ctrlZ());
    expect(batch.restorePaths).not.toHaveBeenCalled();
  });

  it("«Quitar duplicados» quita las copias con el mismo aviso", () => {
    const { h, batch } = setup("idle", snap(["d"]));
    act(() => void h.result.current.removeDuplicates());
    expect(batch.removeWithUndo).toHaveBeenCalledWith(["d"]);
    expect(toast).toHaveBeenCalledWith("Se quitó 1 documento de la lista.", expect.anything());
  });
});
