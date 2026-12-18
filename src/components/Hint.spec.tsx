// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { Hint, TextTip } from "./Hint";

afterEach(cleanup);

describe("Hint", () => {
  it("muestra el tooltip al enfocar con el teclado, sin atributo title nativo", async () => {
    render(
      <Hint label="Quitar a.pdf">
        <Button aria-label="Quitar a.pdf">x</Button>
      </Hint>,
    );
    const btn = screen.getByRole("button", { name: "Quitar a.pdf" });
    expect(btn.hasAttribute("title")).toBe(false);
    await userEvent.tab();
    expect(btn).toBe(document.activeElement);
    expect((await screen.findAllByText("Quitar a.pdf")).some((e) => e.getAttribute("data-slot") === "tooltip-content")).toBe(true);
  });

  it("muestra el tooltip al pasar el raton", async () => {
    render(
      <Hint label="Ayuda larga">
        <Button>x</Button>
      </Hint>,
    );
    await userEvent.hover(screen.getByRole("button"));
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    expect(screen.getByRole("tooltip").textContent).toBe("Ayuda larga");
  });

  it("sin texto no envuelve nada", () => {
    render(
      <Hint label={undefined}>
        <Button>x</Button>
      </Hint>,
    );
    expect(screen.getByRole("button").getAttribute("data-state")).toBeNull();
  });
});

describe("TextTip", () => {
  it("lleva el texto completo (otra cadena) en el tooltip y no usa title", async () => {
    render(<TextTip tip="C:/in/a.pdf" className="truncate" data-testid="n">a.pdf</TextTip>);
    const el = screen.getByTestId("n");
    expect(el.hasAttribute("title")).toBe(false);
    await userEvent.hover(el);
    expect((await screen.findByRole("tooltip")).textContent).toBe("C:/in/a.pdf");
  });

  it("sin tip repite su propio texto, y con focusable entra en el orden de tabulacion", async () => {
    render(<TextTip focusable data-testid="n">nombre largo</TextTip>);
    await userEvent.tab();
    expect(screen.getByTestId("n")).toBe(document.activeElement);
    expect((await screen.findByRole("tooltip")).textContent).toBe("nombre largo");
  });

  it("no es enfocable si no esta recortado ni se pide", () => {
    render(<TextTip tip="x" data-testid="n">a</TextTip>);
    expect(screen.getByTestId("n").hasAttribute("tabindex")).toBe(false);
    expect(screen.getByTestId("n").hasAttribute("data-hit")).toBe(false);
  });

  it("enfocable: ya no es una excepción táctil (sin data-hit) y su zona de impacto es de 40 px", () => {
    render(<TextTip focusable tip="C:/ruta/completa" data-testid="n">ruta</TextTip>);
    const el = screen.getByTestId("n");
    expect(el.hasAttribute("data-hit")).toBe(false);
    expect(el.className).toContain("after:h-10");
    expect(el.className).toContain("after:min-w-10");
  });

  it("un toque con el dedo abre el consejo, otro toque lo cierra y tocar fuera también", async () => {
    render(<><TextTip focusable tip="C:/ruta/completa" data-testid="n">ruta</TextTip><button>fuera</button></>);
    const el = screen.getByTestId("n");
    await userEvent.pointer({ keys: "[TouchA]", target: el });
    expect((await screen.findByRole("tooltip")).textContent).toBe("C:/ruta/completa");
    await userEvent.pointer({ keys: "[TouchA]", target: el });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    await userEvent.pointer({ keys: "[TouchA]", target: el });
    await screen.findByRole("tooltip");
    await userEvent.pointer({ keys: "[TouchA]", target: screen.getByRole("button", { name: "fuera" }) });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});
