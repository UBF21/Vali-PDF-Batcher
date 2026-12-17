// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunPanel } from "./RunPanel";
import { createRunControl } from "./runControl";
import type { Plan, Progress } from "./types";

const plan: Plan = {
  lots: [
    { n: 1, docs: [0], pages: 10, estBytes: 1, exceeds: false },
    { n: 2, docs: [1], pages: 10, estBytes: 1, exceeds: false },
  ],
  pending: [],
  stats: { lots: 2, pages: 20, fill: 1, estBytes: 2, low: 0, exceeds: 0 },
};
const progress: Progress = { phase: "merge", lot: 2, lotsTotal: 2, pdfsDone: 1, pagesDone: 10, lotsSealed: 1, pct: 0.5, outcomes: [{ n: 1, status: "sealed" }] };

afterEach(cleanup);

describe("RunPanel", () => {
  it("sin progreso muestra «Preparando…» y el botón Cancelar activo", () => {
    render(<RunPanel progress={null} plan={plan} onCancel={() => undefined} />);
    expect(screen.getAllByText("Preparando…").length).toBeGreaterThan(0);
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
describe("RunPanel · pausa", () => {
  it("Pausar llama a onPause(true), cambia a Reanudar y muestra «En pausa»", async () => {
    const onPause = vi.fn(async () => true);
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} onPause={onPause} />);
    expect(screen.queryByText(/En pausa/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    expect(onPause).toHaveBeenCalledWith(true);
    expect(await screen.findByRole("button", { name: "Reanudar" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/En pausa/);
  });
  it("Reanudar llama a onPause(false) y quita el aviso", async () => {
    const onPause = vi.fn(async () => true);
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} onPause={onPause} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await userEvent.click(await screen.findByRole("button", { name: "Reanudar" }));
    expect(onPause).toHaveBeenLastCalledWith(false);
    await screen.findByRole("button", { name: "Pausar" });
    expect(screen.queryByText(/En pausa/)).toBeNull();
  });
  it("si la pausa falla no cambia el estado", async () => {
    const onPause = vi.fn(async () => false);
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} onPause={onPause} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() => expect(onPause).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Pausar" })).toBeTruthy();
    expect(screen.queryByText(/En pausa/)).toBeNull();
  });
  it("se puede cancelar estando en pausa", async () => {
    const onCancel = vi.fn(async () => true);
    render(<RunPanel progress={progress} plan={plan} onCancel={onCancel} onPause={async () => true} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("RunPanel · cambio de vista (panel desmontado y vuelto a montar)", () => {
  const paused = { ...progress, paused: true };
  it("en pausa, al volver el botón dice «Reanudar» y reanudar llama a onPause(false)", async () => {
    const control = createRunControl();
    const onPause = vi.fn(async () => true);
    const first = render(<RunPanel progress={paused} plan={plan} onCancel={() => undefined} onPause={onPause} control={control} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await screen.findByRole("button", { name: "Reanudar" });
    first.unmount();
    render(<RunPanel progress={paused} plan={plan} onCancel={() => undefined} onPause={onPause} control={control} />);
    expect(screen.getByRole("button", { name: "Reanudar" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/En pausa/);
    await userEvent.click(screen.getByRole("button", { name: "Reanudar" }));
    expect(onPause).toHaveBeenLastCalledWith(false);
    await screen.findByRole("button", { name: "Pausar" });
  });
  it("cancelando, al volver sigue «Cancelando…» (no se ofrece cancelar dos veces)", async () => {
    const control = createRunControl();
    const onCancel = vi.fn(() => new Promise<boolean>(() => undefined));
    const first = render(<RunPanel progress={progress} plan={plan} onCancel={onCancel} control={control} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    first.unmount();
    render(<RunPanel progress={progress} plan={plan} onCancel={onCancel} control={control} />);
    const b = screen.getByRole("button", { name: /Cancelando/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
  it("el tiempo transcurrido no vuelve a cero al volver a montarse", () => {
    let t = 0;
    const control = createRunControl(() => t);
    const first = render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} control={control} />);
    first.unmount();
    t = 125_000;
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} control={control} />);
    expect(screen.getByTestId("run-elapsed").textContent).toBe("02:05");
  });
});

describe("RunPanel · pantalla rediseñada", () => {
  it("muestra título, páginas del lote en el subtítulo y estadísticas con totales", () => {
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Uniendo los lotes" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Lote 2 de 2 · 0 de 10 págs/);
    const stats = screen.getByRole("group", { name: "Estadísticas de la unión" });
    expect(stats.textContent).toMatch(/Lotes listos/);
    expect(stats.textContent).toMatch(/Transcurrido/);
  });
  it("lista los lotes con su estado como actividad: en curso arriba, luego el sellado y al final el pendiente", () => {
    const p3: Plan = { ...plan, lots: [...plan.lots, { n: 3, docs: [2], pages: 5, estBytes: 1, exceeds: false }] };
    render(<RunPanel progress={progress} plan={p3} onCancel={() => undefined} />);
    const items = within(screen.getByRole("list", { name: "Lotes de la unión" })).getAllByRole("listitem").map((li) => li.getAttribute("data-status"));
    expect(items).toEqual(["active", "sealed", "pending"]);
  });
  it("en el cierre: 100 %, todas las fases hechas, verificaciones marcadas y el pie inerte", () => {
    render(<RunPanel progress={{ ...progress, phase: "reports" }} plan={plan} onCancel={() => undefined} closing="saved" />);
    expect(screen.getByRole("heading", { name: "Unión completada" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Todo unido correctamente" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("1 lote · 10 págs");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getAllByRole("listitem").filter((li) => li.closest("ol")).map((li) => li.getAttribute("data-state"))).toEqual(["done", "done", "done", "done"]);
    expect(within(screen.getByRole("list", { name: "Guardando resultados" })).getAllByRole("listitem").every((li) => li.getAttribute("data-state") === "done")).toBe(true);
    expect(screen.getByRole("button", { name: "Pausar" }).closest("footer")?.hasAttribute("inert")).toBe(true);
  });
  it("en la celebración las barras de la franja ondean", () => {
    render(<RunPanel progress={{ ...progress, phase: "reports" }} plan={plan} onCancel={() => undefined} closing="done" />);
    expect(screen.getByTestId("run-rail").querySelectorAll("[data-wave]").length).toBe(plan.lots.length);
    expect(screen.getByTestId("run-done")).toBeTruthy();
  });
  it("al pausar el lote en curso figura como Pausado", async () => {
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} onPause={async () => true} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    await screen.findByRole("button", { name: "Reanudar" });
    expect(within(screen.getByRole("list", { name: "Lotes de la unión" })).getAllByRole("listitem").map((li) => li.getAttribute("data-status"))).toEqual(["paused", "sealed"]);
  });
  it("tranquiliza sobre los originales según la opción", () => {
    const { rerender } = render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} />);
    expect(screen.getByText(/Tus PDFs originales no se modifican\./)).toBeTruthy();
    rerender(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} originalsMode="move" />);
    expect(screen.getByText(/no se tocan hasta el final/)).toBeTruthy();
  });

  it("pedir la pausa muestra «Pausando…» hasta que el motor la confirma; entonces «En pausa»", async () => {
    const onPause = vi.fn(async () => true);
    const running = { ...progress, paused: false };
    const { rerender } = render(<RunPanel progress={running} plan={plan} onCancel={() => undefined} onPause={onPause} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    expect(await screen.findByRole("button", { name: "Reanudar" })).toBeTruthy();
    expect(screen.getAllByText(/Pausando…/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/En pausa/)).toBeNull();
    rerender(<RunPanel progress={{ ...running, paused: true }} plan={plan} onCancel={() => undefined} onPause={onPause} />);
    expect(screen.getByText(/En pausa/)).toBeTruthy();
    expect(screen.queryByText(/Pausando…/)).toBeNull();
  });
  it("un motor que no informa la pausa (eventos antiguos) se da por detenido al aceptar la orden", async () => {
    render(<RunPanel progress={progress} plan={plan} onCancel={() => undefined} onPause={async () => true} />);
    await userEvent.click(screen.getByRole("button", { name: "Pausar" }));
    expect(await screen.findByText(/En pausa/)).toBeTruthy();
    expect(screen.queryByText(/Pausando…/)).toBeNull();
  });
});
