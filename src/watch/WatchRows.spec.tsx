// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FolderRow, Group, NumberRow, SwitchRow } from "./WatchRows";

afterEach(cleanup);

describe("filas de la vista Vigilancia", () => {
  it("el grupo es una sección con su título y el interruptor tiene nombre", async () => {
    const onChange = vi.fn();
    render(
      <Group title="Qué vigilar">
        <SwitchRow label="Incluir subcarpetas" help="x" checked={false} onChange={onChange} />
      </Group>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Qué vigilar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("switch", { name: "Incluir subcarpetas" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("la carpeta muestra su ruta (o «Sin elegir») y «Elegir…» pide otra", async () => {
    const onPick = vi.fn();
    const { rerender } = render(<FolderRow label="Carpeta a vigilar" help="x" value="" onPick={onPick} />);
    expect(screen.getByText("Sin elegir")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Elegir… Carpeta a vigilar" }));
    expect(onPick).toHaveBeenCalledTimes(1);
    rerender(<FolderRow label="Carpeta a vigilar" help="x" value="C:\Entrada" onPick={onPick} disabled />);
    expect(screen.getByText("C:\\Entrada")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Elegir… Carpeta a vigilar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("el número se acota al confirmarlo y uno inválido vuelve al anterior", async () => {
    const onChange = vi.fn();
    render(<NumberRow label="Mínimo de documentos" help="x" value={5} min={1} max={1000} onChange={onChange} />);
    const box = screen.getByRole("spinbutton", { name: "Mínimo de documentos" }) as HTMLInputElement;
    await userEvent.clear(box);
    await userEvent.type(box, "5000{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(1000);
    await userEvent.clear(box);
    await userEvent.tab();
    expect(box.value).toBe("5");
  });
});
