// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunPanel } from "./RunPanel";
import type { Plan, Progress } from "./types";

const plan: Plan = {
  lots: [
    { n: 1, docs: [0], pages: 10, estBytes: 1, exceeds: false },
    { n: 2, docs: [1], pages: 10, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 2, pages: 20, fill: 1, estBytes: 2, low: 0, exceeds: 0 },
};
const progress: Progress = { phase: "merge", lot: 2, lotsTotal: 2, pdfsDone: 1, pagesDone: 10, lotsSealed: 1, pct: 0.5 };

afterEach(cleanup);

describe("RunPanel", () => {
  it("sin progreso muestra «Preparando…» y el botón Cancelar activo", () => {
    render(<RunPanel progress={null} plan={plan} onCancel={() => undefined} />);
    expect(screen.getByText("Preparando…")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("con progreso muestra el lote actual y el avance accesible", () => {
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} />);
    expect(screen.getByText("Lote 2 de 2")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  });
  it("al cancelar pasa a «Cancelando…» deshabilitado y llama una sola vez", async () => {
    const onCancel = vi.fn(() => new Promise<boolean>(() => undefined));
    render(<RunPanel progress={progress} plan={plan} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    const b = (await screen.findByRole("button", { name: "Cancelando…" })) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await userEvent.click(b);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
  it("si la cancelación falla el botón vuelve a habilitarse", async () => {
    const onCancel = vi.fn(async () => false);
    render(<RunPanel progress={progress} plan={plan} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled).toBe(false));
  });
  it("si la cancelación se acepta sigue en «Cancelando…» hasta que termine la unión", async () => {
    render(<RunPanel progress={progress} plan={plan} onCancel={async () => true} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await screen.findByRole("button", { name: "Cancelando…" });
  });
});

describe("RunPanel · cancelación que no termina", () => {
  it("si el resultado final no llega, el botón se vuelve a ofrecer con un aviso", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<RunPanel progress={progress} plan={plan} onCancel={() => Promise.resolve(true)} />);
      await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
      expect(await screen.findByRole("button", { name: "Cancelando…" })).toBeTruthy();
      await vi.advanceTimersByTimeAsync(20_000);
      const b = (await screen.findByRole("button", { name: "Cancelar" })) as HTMLButtonElement;
      expect(b.disabled).toBe(false);
      expect(screen.getByRole("alert").textContent).toMatch(/tarda más de lo normal/);
    } finally {
      vi.useRealTimers();
    }
  });
});
