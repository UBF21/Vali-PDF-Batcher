// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WatchIndicator } from "./WatchIndicator";

afterEach(cleanup);

describe("WatchIndicator", () => {
  it("apagada no se ve", () => {
    const { container } = render(<WatchIndicator active={false} folder="C:\Entrada" onStop={vi.fn()} onOpen={vi.fn()} />);
    expect(container.textContent).toBe("");
  });

  it("activa dice qué carpeta vigila, lleva a la vista y se detiene desde la barra", async () => {
    const onStop = vi.fn();
    const onOpen = vi.fn();
    render(<WatchIndicator active folder="C:\Entrada" onStop={onStop} onOpen={onOpen} />);
    expect(screen.getByText("Vigilando: C:\\Entrada")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Vigilando: C:\\Entrada" }));
    await userEvent.click(screen.getByRole("button", { name: "Detener" }));
    expect([onOpen.mock.calls.length, onStop.mock.calls.length]).toEqual([1, 1]);
  });

  it("los dos botones miden al menos 40 px (P10): el icono no se encoge a 32 px con la barra plegada", () => {
    render(<WatchIndicator active folder="C:\Entrada" onStop={vi.fn()} onOpen={vi.fn()} />);
    const eye = screen.getByRole("button", { name: "Vigilando: C:\\Entrada" }).className.split(/\s+/);
    expect(eye).toContain("size-10");
    expect(eye.some((c) => /^size-[6-9]$/.test(c))).toBe(false);
    expect(screen.getByRole("button", { name: "Detener" }).className.split(/\s+/)).toContain("h-10");
  });
});
