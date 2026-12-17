// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LaunchNotice } from "./LaunchNotice";

afterEach(cleanup);

describe("LaunchNotice", () => {
  it("sin PDFs en espera no muestra nada", () => {
    const { container } = render(<LaunchNotice count={0} running={false} onAdd={vi.fn()} onDismiss={vi.fn()} />);
    expect(container.textContent).toBe("");
  });

  it("con la unión terminada ofrece añadirlos y descartarlos (botones de shadcn con nombre accesible)", () => {
    const onAdd = vi.fn();
    const onDismiss = vi.fn();
    render(<LaunchNotice count={3} running={false} onAdd={onAdd} onDismiss={onDismiss} />);
    expect(screen.getByRole("status").textContent).toContain("Hay 3 PDFs nuevos recibidos de otra aplicación.");
    fireEvent.click(screen.getByRole("button", { name: "Añadirlos" }));
    fireEvent.click(screen.getByRole("button", { name: "Descartar los PDFs recibidos" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("con una unión en curso explica que espera y no ofrece añadirlos todavía", () => {
    render(<LaunchNotice count={1} running onAdd={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain("Hay 1 PDF nuevo recibido de otra aplicación. Se podrán añadir cuando termine la unión en curso.");
    expect(screen.queryByRole("button", { name: "Añadirlos" })).toBeNull();
  });
});
