// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EncryptDialog } from "./EncryptDialog";

const TEST_PASSWORD = "clave-e2e";
afterEach(cleanup);

describe("EncryptDialog", () => {
  it("cerrado no muestra nada", () => {
    render(<EncryptDialog open={false} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("los campos son de tipo contraseña, sin autocompletar, y Cifrar y unir empieza deshabilitado", () => {
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={vi.fn()} />);
    const open = screen.getByLabelText("Contraseña para abrir") as HTMLInputElement;
    expect(open.type).toBe("password");
    expect(open.autocomplete).toBe("new-password");
    expect((screen.getByRole("button", { name: "Cifrar y unir" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("confirma con la clave una sola vez y solo las claves escritas", async () => {
    const onConfirm = vi.fn();
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={onConfirm} />);
    await userEvent.type(screen.getByLabelText("Contraseña para abrir"), TEST_PASSWORD);
    await userEvent.type(screen.getByLabelText("Repetir contraseña"), TEST_PASSWORD);
    await userEvent.click(screen.getByRole("button", { name: "Cifrar y unir" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({ user: TEST_PASSWORD });
  });

  it("si no coinciden avisa y no confirma", async () => {
    const onConfirm = vi.fn();
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={onConfirm} />);
    await userEvent.type(screen.getByLabelText("Contraseña para abrir"), TEST_PASSWORD);
    await userEvent.type(screen.getByLabelText("Repetir contraseña"), "otra");
    expect(screen.getByRole("alert").textContent).toContain("no coinciden");
    expect((screen.getByRole("button", { name: "Cifrar y unir" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("permite solo la clave de permisos", async () => {
    const onConfirm = vi.fn();
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={onConfirm} />);
    await userEvent.type(screen.getByLabelText("Contraseña de permisos"), TEST_PASSWORD);
    await userEvent.click(screen.getByRole("button", { name: "Cifrar y unir" }));
    expect(onConfirm).toHaveBeenCalledWith({ owner: TEST_PASSWORD });
  });

  it("el ojo muestra y oculta las claves", async () => {
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Mostrar contraseña" }));
    expect((screen.getByLabelText("Contraseña para abrir") as HTMLInputElement).type).toBe("text");
    await userEvent.click(screen.getByRole("button", { name: "Ocultar contraseña" }));
    expect((screen.getByLabelText("Contraseña para abrir") as HTMLInputElement).type).toBe("password");
  });

  it("Cancelar y Escape cancelan sin confirmar y al reabrir no queda nada escrito", async () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const { rerender } = render(<EncryptDialog open onCancel={onCancel} onConfirm={onConfirm} />);
    await userEvent.type(screen.getByLabelText("Contraseña para abrir"), TEST_PASSWORD);
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    rerender(<EncryptDialog open={false} onCancel={onCancel} onConfirm={onConfirm} />);
    rerender(<EncryptDialog open onCancel={onCancel} onConfirm={onConfirm} />);
    expect((screen.getByLabelText("Contraseña para abrir") as HTMLInputElement).value).toBe("");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("no escribe nunca la clave en la consola", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    render(<EncryptDialog open onCancel={vi.fn()} onConfirm={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Contraseña para abrir"), TEST_PASSWORD);
    const printed = spies.flatMap((s) => s.mock.calls).flat().map(String).join(" ");
    expect(printed).not.toContain(TEST_PASSWORD);
    spies.forEach((s) => s.mockRestore());
  });
});
