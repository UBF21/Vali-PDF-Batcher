// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ loadStore: vi.fn(), saveStore: vi.fn() }));
vi.mock("./api", () => ({ api: { loadStore: mocked.loadStore, saveStore: mocked.saveStore } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { MemoryControls } from "./MemoryControls";
import { rememberOrder, resetMemoryForTests } from "./memoryStore";

beforeEach(() => {
  resetMemoryForTests();
  mocked.loadStore.mockReset().mockResolvedValue(null);
  mocked.saveStore.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const forget = () => screen.getByRole("button", { name: "Olvidar el orden manual" });

describe("MemoryControls: olvidar el orden manual", () => {
  it("mientras carga lo dice y no deja olvidar; luego, sin nada recordado, lo dice y el botón sigue apagado", async () => {
    let done: (v: unknown) => void = () => undefined;
    mocked.loadStore.mockReturnValue(new Promise((r) => (done = r)));
    render(<MemoryControls />);
    expect(screen.getByRole("status").textContent).toBe("Leyendo la memoria…");
    expect((forget() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => done(null));
    expect(screen.getByRole("status").textContent).toBe("No hay nada recordado todavía.");
    expect((forget() as HTMLButtonElement).disabled).toBe(true);
  });

  it("con cosas recordadas dice cuántas y, tras confirmar, las olvida y guarda el almacén vacío", async () => {
    mocked.loadStore.mockResolvedValue({ schemaVersion: 1, manualOrder: { "c:/a.pdf": 0, "c:/b.pdf": 1 } });
    render(<MemoryControls />);
    await screen.findByText("Se recuerda la posición de 2 documentos.");
    await userEvent.click(forget());
    expect(await screen.findByText("¿Olvidar el orden manual?")).toBeTruthy();
    expect(mocked.saveStore).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Olvidar" }));
    await waitFor(() => expect(mocked.saveStore).toHaveBeenCalledWith("memory", { schemaVersion: 1, manualOrder: {} }));
    await screen.findByText("No hay nada recordado todavía.");
  });

  it("«Conservar» cierra la confirmación sin tocar nada; una sola posición usa el singular", async () => {
    render(<MemoryControls />);
    await act(async () => rememberOrder(["C:/a.pdf"]));
    await screen.findByText("Se recuerda la posición de 1 documento.");
    await userEvent.click(forget());
    await userEvent.click(await screen.findByRole("button", { name: "Conservar" }));
    await waitFor(() => expect(screen.queryByText("¿Olvidar el orden manual?")).toBeNull());
    expect(mocked.saveStore).toHaveBeenCalledTimes(1);
  });

  it("un archivo dañado se dice y se puede olvidar para empezar de cero", async () => {
    mocked.loadStore.mockRejectedValue("dañado");
    render(<MemoryControls />);
    await screen.findByText(/estaba dañado/);
    expect((forget() as HTMLButtonElement).disabled).toBe(false);
  });

  it("una memoria de una versión futura se explica y no se puede olvidar desde aquí", async () => {
    mocked.loadStore.mockResolvedValue({ schemaVersion: 9, manualOrder: { "c:/a.pdf": 0 } });
    render(<MemoryControls />);
    await screen.findByText(/versión más nueva/);
    expect((forget() as HTMLButtonElement).disabled).toBe(true);
  });
});
