// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OVERWRITE_LIST_MAX, OverwriteDialog } from "./OverwriteDialog";
import type { ConflictFile } from "./types";

afterEach(cleanup);
const file = (n: number): ConflictFile => ({ path: `C:/out/Lote_${n}.pdf`, name: `Lote_${n}.pdf`, bytes: n });

describe("OverwriteDialog", () => {
  it("cerrado no muestra nada", () => {
    render(<OverwriteDialog files={null} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
  it("lista los archivos, avisa de que no se puede deshacer y el foco empieza en Cancelar", () => {
    render(<OverwriteDialog files={[file(1), file(2)]} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("no se puede deshacer");
    expect(dialog.textContent).toContain("2 archivos");
    expect(screen.getByRole("list", { name: "Archivos que se sobrescribirán" }).textContent).toContain("Lote_1.pdf");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Sobrescribir" }));
  });
  it("con un solo archivo usa el singular", () => {
    render(<OverwriteDialog files={[file(1)]} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("alertdialog").textContent).toContain("ya existe 1 archivo");
  });
  it("resume lo que sobra de la lista", () => {
    const many = Array.from({ length: OVERWRITE_LIST_MAX + 3 }, (_, i) => file(i));
    render(<OverwriteDialog files={many} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(OVERWRITE_LIST_MAX + 1);
    expect(screen.getByText("y 3 más")).toBeTruthy();
  });
  it("Sobrescribir confirma; Cancelar y Escape cancelan sin confirmar", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<OverwriteDialog files={[file(1)]} onCancel={onCancel} onConfirm={onConfirm} />);
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Sobrescribir" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it("sale también en inglés", async () => {
    const { default: i18next } = await import("i18next");
    await i18next.changeLanguage("en");
    try {
      render(<OverwriteDialog files={[file(1), file(2)]} onCancel={vi.fn()} onConfirm={vi.fn()} />);
      expect(screen.getByRole("alertdialog").textContent).toContain("cannot be undone");
      expect(screen.getByRole("button", { name: "Overwrite" })).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    } finally {
      await i18next.changeLanguage("es");
    }
  });
});
