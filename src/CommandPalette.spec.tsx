// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";

beforeEach(() => {
  // cmdk y Radix miden y desplazan: jsdom no trae estas APIs.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

const commands = (): PaletteCommand[] => [
  { id: "batch", label: "Ir a Lotes", keys: "Ctrl 1", run: vi.fn() },
  { id: "docs", label: "Ir a Ayuda", keys: "Ctrl 2", run: vi.fn() },
  { id: "theme", label: "Cambiar el tema", run: vi.fn() },
];

describe("CommandPalette (spec §5.20: paleta de comandos)", () => {
  it("abierta, lista los comandos con su atajo y un buscador enfocado", async () => {
    render(<CommandPalette open onOpenChange={() => undefined} commands={commands()} />);
    expect(await screen.findByRole("dialog", { name: "Paleta de comandos" })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Ir a Lotes/ })).toBeTruthy();
    expect(screen.getByText("Ctrl 2")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("escribir filtra los comandos y Intro ejecuta el elegido y cierra la paleta", async () => {
    const list = commands();
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} commands={list} />);
    const user = userEvent.setup();
    await user.keyboard("tema");
    await waitFor(() => expect(screen.queryByRole("option", { name: /Ir a Lotes/ })).toBeNull());
    await user.keyboard("{Enter}");
    expect(list[2].run).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hacer clic en un comando lo ejecuta", async () => {
    const list = commands();
    render(<CommandPalette open onOpenChange={() => undefined} commands={list} />);
    await userEvent.click(await screen.findByRole("option", { name: /Ir a Ayuda/ }));
    expect(list[1].run).toHaveBeenCalledTimes(1);
  });

  it("sin coincidencias lo dice, y cerrada no pinta nada", async () => {
    const { rerender } = render(<CommandPalette open onOpenChange={() => undefined} commands={commands()} />);
    await userEvent.keyboard("zzzzz");
    expect(await screen.findByText("Ningún comando coincide.")).toBeTruthy();
    rerender(<CommandPalette open={false} onOpenChange={() => undefined} commands={commands()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
