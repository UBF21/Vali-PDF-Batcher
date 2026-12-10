// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Onboarding } from "./Onboarding";

afterEach(cleanup);

function setup(destination = "") {
  const onFinish = vi.fn();
  const onPickDestination = vi.fn();
  const user = userEvent.setup();
  render(<Onboarding open destination={destination} onPickDestination={onPickDestination} onFinish={onFinish} />);
  return { user, onFinish, onPickDestination };
}
const next = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Siguiente" }));

describe("Onboarding", () => {
  it("el primer paso explica qué hace la app y que los originales no se tocan", () => {
    setup();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Paso 1 de 3")).toBeTruthy();
    expect(screen.getAllByText(/Tus PDFs originales no se tocan/).length).toBeGreaterThan(0);
  });

  it("el segundo paso muestra Elige, Revisa y Une en orden", async () => {
    const { user } = setup();
    await next(user);
    expect(screen.getByText("Paso 2 de 3")).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/Elige/);
    expect(items[1]).toMatch(/Revisa/);
    expect(items[2]).toMatch(/Une/);
  });

  it("Atrás vuelve al paso anterior y Saltar solo existe antes del último", async () => {
    const { user } = setup();
    await next(user);
    await user.click(screen.getByRole("button", { name: "Atrás" }));
    expect(screen.getByText("Paso 1 de 3")).toBeTruthy();
    await next(user);
    await next(user);
    expect(screen.getByText("Paso 3 de 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Saltar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Siguiente" })).toBeNull();
  });

  it("Saltar termina sin ejemplo", async () => {
    const { user, onFinish } = setup();
    await user.click(screen.getByRole("button", { name: "Saltar" }));
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("el último paso permite elegir carpeta y muestra la elegida", async () => {
    const { user, onPickDestination } = setup();
    await next(user);
    await next(user);
    await user.click(screen.getByRole("button", { name: /Elegir carpeta/ }));
    expect(onPickDestination).toHaveBeenCalledTimes(1);
    cleanup();
    const again = setup("C:/salida");
    await next(again.user);
    await next(again.user);
    expect(screen.getByText("C:/salida")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cambiar carpeta/ })).toBeTruthy();
  });

  it("«Probar con un ejemplo» termina con ejemplo", async () => {
    const { user, onFinish } = setup();
    await next(user);
    await next(user);
    await user.click(screen.getByRole("button", { name: "Probar con un ejemplo" }));
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("«Empezar sin ejemplo» termina sin ejemplo", async () => {
    const { user, onFinish } = setup();
    await next(user);
    await next(user);
    await user.click(screen.getByRole("button", { name: "Empezar sin ejemplo" }));
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("Esc cierra la bienvenida con onFinish(false)", async () => {
    const { user, onFinish } = setup();
    await user.keyboard("{Escape}");
    expect(onFinish).toHaveBeenCalledWith(false);
    expect(onFinish).not.toHaveBeenCalledWith(true);
  });
});

describe("Onboarding · secciones de perfiles e historial", () => {
  it("el último paso las menciona con sus atajos, además de la Ayuda", async () => {
    render(<Onboarding open destination="" onPickDestination={() => undefined} onFinish={() => undefined} />);
    for (let i = 0; i < 2; i++) await userEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toMatch(/Perfiles.*Ctrl \+ 3/);
    expect(dialog.textContent).toMatch(/Historial.*Ctrl \+ 4/);
    expect(dialog.textContent).toContain("«Ayuda»");
  });
});
