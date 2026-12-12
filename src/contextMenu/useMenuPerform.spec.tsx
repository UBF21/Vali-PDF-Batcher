// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { DocInfo, Plan } from "../types";
import { useMenuPerform } from "./useMenuPerform";
import type { MenuHost } from "./performAction";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const d = (n: string): DocInfo => ({ path: `C:/in/${n}`, name: n, size: 1, pages: 1, status: "ok", modified: 0 });
const docs = [d("a.pdf"), d("b.pdf"), d("c.pdf")];
const planOf = (lots: number[][]): Plan => ({
  lots: lots.map((l, i) => ({ n: i + 1, docs: l, pages: l.length, estBytes: 1, exceeds: false })),
  pending: [],
  stats: { lots: lots.length, pages: 3, fill: 1, estBytes: 1, low: 0, exceeds: 0 },
});
const host = (over: Partial<MenuHost> = {}): MenuHost => ({
  docs,
  plan: planOf([[0], [1], [2]]),
  setPicked: vi.fn(),
  openPreview: vi.fn(),
  openDoc: vi.fn().mockResolvedValue(undefined),
  reveal: vi.fn().mockResolvedValue(undefined),
  move: vi.fn(),
  moveToLot: vi.fn().mockReturnValue(true),
  remove: vi.fn(),
  showDuplicates: vi.fn(),
  onError: vi.fn(),
  ...over,
});

let copied: string[] = [];
beforeEach(() => {
  copied = [];
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
});
afterEach(cleanup);

describe("useMenuPerform", () => {
  it("copiar lleva el texto al portapapeles y avisa", async () => {
    const { result } = renderHook(() => useMenuPerform(host()));
    await act(async () => result.current.perform({ type: "copy", text: "C:/in/a.pdf", what: "path" }));
    expect(copied).toEqual(["C:/in/a.pdf"]);
    expect(toast.success).toHaveBeenCalledWith("Ruta copiada");
  });

  it("si el portapapeles se deniega y no hay respaldo, avisa del error en pantalla", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => Promise.reject(new Error("no")) } });
    document.execCommand = vi.fn().mockReturnValue(false);
    const h = host();
    const { result } = renderHook(() => useMenuPerform(h));
    await act(async () => result.current.perform({ type: "copy", text: "x", what: "name" }));
    expect(h.onError).toHaveBeenCalled();
  });

  it("mover a un lote concreto lo pide y, al llegar el plan nuevo, dice dónde acabó (exacto)", () => {
    const h = host();
    const { result, rerender } = renderHook((p: MenuHost) => useMenuPerform(p), { initialProps: h });
    act(() => result.current.perform({ type: "moveToLot", paths: ["C:/in/a.pdf"], to: "next" }));
    expect(h.moveToLot).toHaveBeenCalledWith(["C:/in/a.pdf"], 2);
    rerender({ ...h, plan: planOf([[1], [0, 2]]) });
    expect(toast.success).toHaveBeenCalledWith("Movido al lote 2.");
  });

  it("si el plan lo deja en otro lote, el aviso lo dice con claridad", () => {
    const h = host();
    const { result, rerender } = renderHook((p: MenuHost) => useMenuPerform(p), { initialProps: h });
    act(() => result.current.perform({ type: "moveToLot", paths: ["C:/in/a.pdf"], to: "next" }));
    rerender({ ...h, plan: planOf([[1], [2], [0]]) });
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.info).mock.calls[0]?.[0])).toContain("a.pdf");
  });

  it("si mover no se puede (orden automático), no queda ningún aviso pendiente", () => {
    const h = host({ moveToLot: vi.fn().mockReturnValue(false) });
    const { result, rerender } = renderHook((p: MenuHost) => useMenuPerform(p), { initialProps: h });
    act(() => result.current.perform({ type: "moveToLot", paths: ["C:/in/a.pdf"], to: "next" }));
    rerender({ ...h, plan: planOf([[1], [0], [2]]) });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("quitar un lote grande abre la confirmación; «Conservar» no quita y confirmar sí", async () => {
    const h = host();
    const { result } = renderHook(() => useMenuPerform(h));
    const { rerender } = render(<>{result.current.dialogs}</>);
    act(() => result.current.perform({ type: "remove", paths: ["C:/in/a.pdf", "C:/in/b.pdf"], label: "", confirmLot: 2 }));
    rerender(<>{result.current.dialogs}</>);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("2");
    screen.getByRole("button", { name: "Conservar" }).click();
    expect(h.remove).not.toHaveBeenCalled();
  });
});
