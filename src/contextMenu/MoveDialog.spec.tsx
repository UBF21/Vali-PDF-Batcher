// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoveDialog, parseLot } from "./MoveDialog";

afterEach(cleanup);

describe("parseLot", () => {
  it("acepta enteros de 1 a max y rechaza el resto", () => {
    expect([parseLot("1", 3), parseLot(" 3 ", 3), parseLot("2", 3)]).toEqual([1, 3, 2]);
    for (const bad of ["", "  ", "0", "4", "-1", "1.5", "abc", "1e1"]) expect(parseLot(bad, 3)).toBeNull();
  });
});

describe("MoveDialog", () => {
  it("cerrado no pinta nada", () => {
    render(<MoveDialog count={0} max={3} onClose={() => undefined} onMove={() => undefined} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("un número válido mueve y cierra", async () => {
    const onMove = vi.fn();
    const onClose = vi.fn();
    render(<MoveDialog count={2} max={3} onClose={onClose} onMove={onMove} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Lote de destino"), "2{Enter}");
    expect(onMove).toHaveBeenCalledWith(2);
    expect(onClose).toHaveBeenCalled();
  });

  it("uno inválido muestra el error accesible y no mueve; al corregir desaparece", async () => {
    const onMove = vi.fn();
    render(<MoveDialog count={1} max={3} onClose={() => undefined} onMove={onMove} />);
    const input = screen.getByLabelText("Lote de destino");
    await userEvent.type(input, "9{Enter}");
    expect(onMove).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Elige un número entre 1 y 3.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await userEvent.type(input, "{Backspace}2");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Cancelar cierra sin mover", async () => {
    const onClose = vi.fn();
    const onMove = vi.fn();
    render(<MoveDialog count={1} max={3} onClose={onClose} onMove={onMove} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onClose).toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
  });
});
