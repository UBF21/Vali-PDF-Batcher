// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "./PageHeader";

afterEach(cleanup);

describe("PageHeader", () => {
  it("muestra título, descripción, el botón de menú (leading) y las acciones", () => {
    render(
      <PageHeader title="Lotes" subtitle="Une tus PDFs" leading={<button aria-label="Plegar o expandir el menú" />}>
        <span>acciones</span>
      </PageHeader>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Lotes" })).toBeTruthy();
    expect(screen.getByText("Une tus PDFs")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Plegar o expandir el menú" })).toBeTruthy();
    expect(screen.getByText("acciones")).toBeTruthy();
  });

  it("sin leading (como en las pruebas de BatchView) no pinta botón", () => {
    render(<PageHeader title="Lotes" subtitle="x" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
