// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LabResult } from "./LabResult";

afterEach(cleanup);

describe("LabResult", () => {
  it("no aparece hasta terminar", () => {
    const { container } = render(<LabResult done={false} lots={[25, 18]} unit="pages" />);
    expect(container.firstChild).toBeNull();
  });
  it("al terminar dice «Resultado: N archivos» y una insignia por lote", () => {
    render(<LabResult done lots={[25, 18, 5]} unit="pages" />);
    expect(screen.getByText("Resultado: 3 archivos")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Lote 1 · 25 pág.", "Lote 2 · 18 pág.", "Lote 3 · 5 pág."]);
  });
  it("con un solo lote va en singular y el peso sale con coma decimal en español", () => {
    render(<LabResult done lots={[11.5]} unit="mb" />);
    expect(screen.getByText("Resultado: 1 archivo")).toBeTruthy();
    expect(screen.getByText("Lote 1 · 11,5 MB")).toBeTruthy();
  });
});
