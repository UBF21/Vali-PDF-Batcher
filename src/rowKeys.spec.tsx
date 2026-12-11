// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRowKeyDown, type RowKeyActions } from "./rowKeys";

afterEach(cleanup);

function List({ actions }: { actions: Record<string, RowKeyActions> }) {
  return (
    <ul data-row-list>
      <li>Lote 1 (cabecera, no es una fila)</li>
      {["a", "b"].map((n) => (
        <li key={n} data-row tabIndex={0} aria-label={n} onKeyDown={(e) => onRowKeyDown(e, actions[n])}>
          {n}
          <input aria-label={`campo ${n}`} />
        </li>
      ))}
      <li>Lote 2 (cabecera)</li>
      <li data-row tabIndex={0} aria-label="c" onKeyDown={(e) => onRowKeyDown(e, actions.c)}>
        c
      </li>
    </ul>
  );
}

const make = () => ({ remove: vi.fn(), toggle: vi.fn(), open: vi.fn() });
const setup = () => {
  const acts = { a: make(), b: make(), c: make() };
  render(<List actions={acts} />);
  return { acts, user: userEvent.setup() };
};
const row = (n: string) => screen.getByLabelText(n, { selector: "li" });

describe("onRowKeyDown (spec §15: flechas, Espacio, Supr e Intro)", () => {
  it("ArrowDown y ArrowUp mueven el foco entre filas, saltando las cabeceras de lote", async () => {
    const { user } = setup();
    row("a").focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row("b"));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row("c"));
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(row("b"));
  });

  it("en los extremos el foco se queda donde está", async () => {
    const { user } = setup();
    row("a").focus();
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(row("a"));
    row("c").focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row("c"));
  });

  it("Home y End van a la primera y a la última fila", async () => {
    const { user } = setup();
    row("b").focus();
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(row("c"));
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(row("a"));
  });

  it("Espacio selecciona, Intro abre el detalle y Supr quita, solo de la fila enfocada", async () => {
    const { acts, user } = setup();
    row("b").focus();
    await user.keyboard(" ");
    await user.keyboard("{Enter}");
    await user.keyboard("{Delete}");
    expect(acts.b.toggle).toHaveBeenCalledTimes(1);
    expect(acts.b.open).toHaveBeenCalledTimes(1);
    expect(acts.b.remove).toHaveBeenCalledTimes(1);
    expect(acts.a.toggle).not.toHaveBeenCalled();
  });

  it("dentro de un campo de la fila las teclas editan el texto: no mueven, no seleccionan ni quitan", async () => {
    const { acts, user } = setup();
    await user.click(screen.getByLabelText("campo a"));
    await user.keyboard("x {ArrowDown}{Delete}{Enter}");
    expect(document.activeElement).toBe(screen.getByLabelText("campo a"));
    expect(acts.a.toggle).not.toHaveBeenCalled();
    expect(acts.a.open).not.toHaveBeenCalled();
    expect(acts.a.remove).not.toHaveBeenCalled();
  });

  it("Alt+flecha mueve el documento (orden manual) y devuelve el foco a la fila movida", async () => {
    const move = vi.fn();
    render(
      <ul data-row-list>
        <li data-row data-path="p1" tabIndex={0} aria-label="uno" onKeyDown={(e) => onRowKeyDown(e, { remove: vi.fn(), move })} />
        <li data-row data-path="p2" tabIndex={0} aria-label="dos" onKeyDown={(e) => onRowKeyDown(e, { remove: vi.fn(), move })} />
      </ul>,
    );
    const user = userEvent.setup();
    screen.getByLabelText("uno").focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(move).toHaveBeenCalledWith(1);
    expect(document.activeElement).toBe(screen.getByLabelText("uno"));
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(move).toHaveBeenLastCalledWith(-1);
  });

  it("sin acción de selección o de detalle esas teclas no hacen nada (y no fallan)", async () => {
    const remove = vi.fn();
    render(
      <ul data-row-list>
        <li data-row tabIndex={0} aria-label="solo" onKeyDown={(e) => onRowKeyDown(e, { remove })} />
      </ul>,
    );
    const user = userEvent.setup();
    screen.getByLabelText("solo").focus();
    await user.keyboard(" {Enter}{Delete}");
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
