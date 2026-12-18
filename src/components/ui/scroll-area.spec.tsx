// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ScrollArea } from "./scroll-area";

afterEach(cleanup);
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("ScrollArea", () => {
  it("muestra el contenido y, por defecto, solo la barra vertical", () => {
    const { container } = render(
      <ScrollArea type="always">
        <p>contenido</p>
      </ScrollArea>,
    );
    expect(screen.getByText("contenido")).toBeTruthy();
    expect(container.querySelector('[data-orientation="horizontal"]')).toBeNull();
    expect(container.querySelector('[data-orientation="vertical"]')).not.toBeNull();
  });

  it("con `horizontal` añade la barra horizontal (el escenario del laboratorio)", () => {
    const { container } = render(
      <ScrollArea horizontal type="always">
        <p>ancho</p>
      </ScrollArea>,
    );
    expect(container.querySelector('[data-orientation="horizontal"]')).not.toBeNull();
  });
});
