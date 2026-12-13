// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpaceDialog } from "./SpaceDialog";
import type { SpaceCheck } from "./types";

afterEach(cleanup);
const GB = 1024 ** 3;
const short = (over: Partial<SpaceCheck> = {}): SpaceCheck => ({ needed: 2 * GB, free: GB, volume: "D:", ok: false, critical: false, ...over });

describe("SpaceDialog", () => {
  it("cerrado no muestra nada", () => {
    render(<SpaceDialog check={null} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("dice cuánto hace falta, cuánto queda y en qué unidad, y el foco empieza en Cancelar", () => {
    render(<SpaceDialog check={short()} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("No hay espacio suficiente en el disco");
    expect(dialog.textContent).toMatch(/necesita unos 2[,.]0 GB en D:/);
    expect(dialog.textContent).toMatch(/quedan 1[,.]0 GB libres/);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));
  });

  it("sin unidad conocida no inventa una", () => {
    render(<SpaceDialog check={short({ volume: "" })} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("alertdialog").textContent).not.toContain(" en ,");
    expect(screen.getByRole("alertdialog").textContent).toContain("necesita unos");
  });

  it("«Unir de todos modos» confirma; Cancelar y Escape cancelan sin confirmar", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<SpaceDialog check={short()} onCancel={onCancel} onConfirm={onConfirm} />);
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Unir de todos modos" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("con un faltante crítico no ofrece seguir adelante", () => {
    render(<SpaceDialog check={short({ critical: true, free: 1000 })} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Unir de todos modos" })).toBeNull();
    expect(screen.getByRole("alertdialog").textContent).toContain("no se puede continuar");
  });
});
