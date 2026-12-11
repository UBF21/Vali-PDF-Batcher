// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LimitPresets } from "./LimitPresets";

afterEach(cleanup);

describe("LimitPresets (spec §5.3: chips rápidos)", () => {
  it("ofrece 25, 50 y 100 páginas y 5, 10 y 20 MB", () => {
    render(<LimitPresets pages="50" mb="" disabled={false} onPick={() => undefined} />);
    for (const n of ["25 págs", "50 págs", "100 págs", "5 MB", "10 MB", "20 MB"]) expect(screen.getByRole("radio", { name: n })).toBeTruthy();
  });
  it("elegir uno cambia solo ese límite y deja el otro", async () => {
    const onPick = vi.fn();
    render(<LimitPresets pages="50" mb="10" disabled={false} onPick={onPick} />);
    await userEvent.click(screen.getByRole("radio", { name: "100 págs" }));
    expect(onPick).toHaveBeenLastCalledWith("100", "10");
    await userEvent.click(screen.getByRole("radio", { name: "5 MB" }));
    expect(onPick).toHaveBeenLastCalledWith("50", "5");
  });
  it("el activo se marca (aria-checked) y desactivado no responde", async () => {
    const onPick = vi.fn();
    const { rerender } = render(<LimitPresets pages="25" mb="" disabled={false} onPick={onPick} />);
    expect(screen.getByRole("radio", { name: "25 págs" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "50 págs" }).getAttribute("aria-checked")).toBe("false");
    rerender(<LimitPresets pages="25" mb="" disabled onPick={onPick} />);
    await userEvent.click(screen.getByRole("radio", { name: "50 págs" }));
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe("LimitPresets · carrusel sin barra", () => {
  it("oculta la barra de desplazamiento y no duplica chips (cada opción aparece una vez para teclado y lector)", () => {
    render(<LimitPresets pages="" mb="" disabled={false} onPick={() => undefined} />);
    const row = screen.getByRole("group", { name: "Límites rápidos" });
    expect(row.style.scrollbarWidth).toBe("none");
    expect(row.className).toContain("[&::-webkit-scrollbar]:hidden");
    expect(screen.getAllByRole("radio")).toHaveLength(6);
  });
  it("tras arrastrar con el ratón, el clic que sigue no elige un chip", () => {
    const onPick = vi.fn();
    render(<LimitPresets pages="" mb="" disabled={false} onPick={onPick} />);
    const row = screen.getByRole("group", { name: "Límites rápidos" });
    const chip = screen.getByRole("radio", { name: "50 págs" });
    fireEvent.pointerDown(row, { pointerType: "mouse", clientX: 100 });
    fireEvent.pointerMove(row, { pointerType: "mouse", clientX: 60 });
    fireEvent.pointerUp(row, { pointerType: "mouse" });
    fireEvent.click(chip);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(chip);
    expect(onPick).toHaveBeenCalledWith("50", "");
  });
  it("centra el chip elegido", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<LimitPresets pages="" mb="" disabled={false} onPick={() => undefined} />);
    rerender(<LimitPresets pages="" mb="10" disabled={false} onPick={() => undefined} />);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ inline: "center" }));
  });
});
