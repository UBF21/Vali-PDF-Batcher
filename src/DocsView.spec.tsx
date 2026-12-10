// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DocsView } from "./DocsView";
import { DOCS } from "./docsContent";

beforeAll(() => {
  // El área de desplazamiento de la lista usa ResizeObserver, que jsdom no trae.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

function setup() {
  const onShowWelcome = vi.fn();
  const onTrySample = vi.fn();
  render(<DocsView onShowWelcome={onShowWelcome} onTrySample={onTrySample} />);
  return { onShowWelcome, onTrySample, user: userEvent.setup() };
}

describe("DocsView", () => {
  it("muestra el encabezado y todos los temas, con el primero abierto", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Ayuda" })).toBeTruthy();
    // El tema abierto repite su vecino en el pie, por eso se busca cada título por separado.
    for (const t of DOCS) expect(screen.getAllByRole("button", { name: t.title }).length, t.id).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("heading", { level: 2, name: DOCS[0].title })).toBeTruthy();
  });

  it("al elegir un tema muestra su contenido", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Duplicados y solo lectura" }));
    expect(screen.getByRole("heading", { level: 2, name: "Duplicados y solo lectura" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Duplicados y solo lectura" }).getAttribute("aria-current")).toBe("true");
  });

  it("el pie lleva al tema siguiente", async () => {
    const { user } = setup();
    // El tema siguiente aparece dos veces: en la lista y en el pie del artículo (el último en el DOM).
    const copies = screen.getAllByRole("button", { name: DOCS[1].title });
    expect(copies).toHaveLength(2);
    await user.click(copies[1]);
    expect(screen.getByRole("heading", { level: 2, name: DOCS[1].title })).toBeTruthy();
  });

  it("la búsqueda filtra los temas y avisa si no hay coincidencias", async () => {
    const { user } = setup();
    const box = screen.getByRole("textbox", { name: "Buscar en la ayuda" });
    await user.type(box, "contrasena");
    expect(screen.getByRole("button", { name: "PDFs con contraseña" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Orden de los documentos" })).toBeNull();
    await user.clear(box);
    await user.type(box, "zzzzqq");
    expect(screen.getByText("Ningún tema coincide con tu búsqueda.")).toBeTruthy();
  });

  it("los botones de la cabecera avisan a la aplicación", async () => {
    const { user, onShowWelcome, onTrySample } = setup();
    await user.click(screen.getByRole("button", { name: /Ver la bienvenida/ }));
    await user.click(screen.getByRole("button", { name: /Probar con un ejemplo/ }));
    expect(onShowWelcome).toHaveBeenCalledTimes(1);
    expect(onTrySample).toHaveBeenCalledTimes(1);
  });
});
