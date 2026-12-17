// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunActions } from "./RunActions";

afterEach(cleanup);
const base = { originals: "keep" as const, paused: false, cancelling: false, pausing: false, stalled: false, onPause: () => undefined, onCancel: () => undefined };

describe("RunActions", () => {
  it("ofrece Pausar y Cancelar con el aviso de originales", () => {
    render(<RunActions {...base} />);
    expect(screen.getByRole("button", { name: "Pausar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
    expect(screen.getByText(/Tus PDFs originales no se modifican\./)).toBeTruthy();
  });
  it("en pausa cambia a Reanudar y llama a los manejadores", async () => {
    const onPause = vi.fn();
    const onCancel = vi.fn();
    render(<RunActions {...base} paused onPause={onPause} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Reanudar" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
  it("durante el cierre el pie queda inerte y atenuado (la unión ya terminó)", () => {
    const { container, rerender } = render(<RunActions {...base} />);
    const footer = container.querySelector("footer") as HTMLElement;
    expect(footer.hasAttribute("inert")).toBe(false);
    rerender(<RunActions {...base} inert />);
    expect(footer.hasAttribute("inert")).toBe(true);
    expect(footer.className).toMatch(/opacity-50/);
  });
  it("cancelando deshabilita ambos botones y el aviso de tardanza usa role=alert", () => {
    render(<RunActions {...base} cancelling stalled />);
    expect((screen.getByRole("button", { name: "Cancelando…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Pausar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
