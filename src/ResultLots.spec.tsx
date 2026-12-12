// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ResultLots } from "./ResultLots";
import type { LotResult } from "./types";

const sealed = (n: number, output: string): LotResult => ({ n, file: output.split("\\").pop() ?? null, output, pages: 10, bytes: 2048, status: "sealed", error: null });
const failed: LotResult = { n: 2, file: null, pages: 0, bytes: 0, status: "failed", error: "disco lleno" };

const OUT = String.raw`C:\out\Lote_001.pdf`;
let copied: string[] = [];
beforeEach(() => {
  copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
});
afterEach(cleanup);

const view = (ui: React.ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const open = (name: string) => fireEvent.contextMenu(screen.getByText(name));

describe("ResultLots", () => {
  it("lista los lotes y 'Abrir ubicación' revela el archivo", () => {
    const onReveal = vi.fn();
    view(<ResultLots results={[sealed(1, OUT)]} onReveal={onReveal} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir ubicación" }));
    expect(onReveal).toHaveBeenCalledWith(OUT);
  });

  it("el menú contextual de un lote sellado ofrece abrir, mostrar y copiar, y cada entrada hace lo suyo", async () => {
    const onReveal = vi.fn();
    const onOpen = vi.fn();
    view(<ResultLots results={[sealed(1, OUT)]} onReveal={onReveal} onOpen={onOpen} />);
    open("Lote_001.pdf");
    fireEvent.click(await screen.findByRole("menuitem", { name: /Abrir PDF/ }));
    expect(onOpen).toHaveBeenCalledWith(OUT);
    open("Lote_001.pdf");
    fireEvent.click(await screen.findByRole("menuitem", { name: /Mostrar en el Explorador/ }));
    expect(onReveal).toHaveBeenCalledWith(OUT);
    open("Lote_001.pdf");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copiar ruta" }));
    await waitFor(() => expect(copied).toEqual([OUT]));
    open("Lote_001.pdf");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copiar nombre" }));
    await waitFor(() => expect(copied.at(-1)).toBe("Lote_001.pdf"));
  });

  it("sin onOpen no se ofrece «Abrir PDF», y un lote fallido no tiene menú propio", async () => {
    view(<ResultLots results={[sealed(1, OUT), failed]} onReveal={vi.fn()} />);
    open("Lote_001.pdf");
    await screen.findByRole("menuitem", { name: /Mostrar en el Explorador/ });
    expect(screen.queryByRole("menuitem", { name: /Abrir PDF/ })).toBeNull();
  });
});
