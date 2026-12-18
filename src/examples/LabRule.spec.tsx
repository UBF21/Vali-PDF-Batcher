// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LabRule } from "./LabRule";

afterEach(cleanup);

describe("LabRule", () => {
  it("muestra «La regla.» en negrita y el texto de la pestaña en gris", () => {
    render(<LabRule tab="adelantar" />);
    expect(screen.getByText("La regla.").tagName).toBe("B");
    expect(screen.getByText(/^Si el siguiente documento no cabe, la app mira/).className).toContain("text-muted-foreground");
  });
  it("cambia el texto con la pestaña y el icono es decorativo", () => {
    const { container, rerender } = render(<LabRule tab="peso" />);
    expect(screen.getByText(/^Igual que por páginas, pero con MB/)).toBeTruthy();
    rerender(<LabRule tab="grande" />);
    expect(screen.getByText(/^Con «Partir documentos grandes»/)).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
