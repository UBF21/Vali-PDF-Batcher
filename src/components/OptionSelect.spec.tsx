// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { OptionSelect } from "./OptionSelect";

afterEach(cleanup);
const options = [
  { value: "a", label: "Natural" },
  { value: "b", label: "Alfabético" },
  { value: "c", label: "Tamaño" },
] as const;

describe("OptionSelect", () => {
  it("muestra la opción elegida en el control", () => {
    render(<OptionSelect value="b" options={options} onChange={() => {}} ariaLabel="Orden" />);
    expect(screen.getByRole("combobox", { name: "Orden" }).textContent).toContain("Alfabético");
  });

  it("al elegir otra opción avisa con su valor", async () => {
    const onChange = vi.fn();
    render(<OptionSelect value="a" options={options} onChange={onChange} ariaLabel="Orden" />);
    await userEvent.click(screen.getByRole("combobox", { name: "Orden" }));
    await userEvent.click(await screen.findByRole("option", { name: "Tamaño" }));
    expect(onChange).toHaveBeenCalledWith("c");
  });

  it("la lista desplegable usa la posición «popper» y el control tiene el estilo del componente Select", async () => {
    render(<OptionSelect value="a" options={options} onChange={() => {}} ariaLabel="Orden" />);
    const trigger = screen.getByRole("combobox", { name: "Orden" });
    expect(trigger.getAttribute("data-slot")).toBe("select-trigger");
    expect(trigger.className).toMatch(/w-full/);
    await userEvent.click(trigger);
    expect((await screen.findByRole("listbox")).closest("[data-slot=select-content]")?.getAttribute("data-align-trigger")).toBe("false");
  });

  it("deshabilitado no se abre", async () => {
    render(<OptionSelect value="a" options={options} onChange={() => {}} ariaLabel="Orden" disabled />);
    const trigger = screen.getByRole("combobox", { name: "Orden" });
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(trigger);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("className ajusta el ancho en lugar del ancho completo", () => {
    render(<OptionSelect value="a" options={options} onChange={() => {}} ariaLabel="Orden" className="w-44" />);
    expect(screen.getByRole("combobox", { name: "Orden" }).className).toMatch(/w-44/);
  });
});

describe("OptionSelect con el valor recortado", () => {
  it("sin tooltip nativo: el texto completo sale en el Tooltip de shadcn y solo si el valor está recortado", async () => {
    const wide = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
    const narrow = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    try {
      render(
        <TooltipProvider delayDuration={0}>
          <OptionSelect value="a" options={[{ value: "a", label: "Natural (doc2 antes que doc10)" }]} onChange={() => {}} ariaLabel="Orden" />
        </TooltipProvider>,
      );
      const trigger = screen.getByRole("combobox", { name: "Orden" });
      expect(trigger.querySelector("[data-slot=select-value]")?.hasAttribute("title")).toBe(false);
      await userEvent.hover(trigger);
      expect((await screen.findAllByText("Natural (doc2 antes que doc10)")).length).toBeGreaterThan(0);
      expect(await screen.findByRole("tooltip")).toBeTruthy();
    } finally {
      wide.mockRestore();
      narrow.mockRestore();
    }
  });

  it("si el valor cabe, no hay tooltip", async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <OptionSelect value="a" options={[{ value: "a", label: "Natural" }]} onChange={() => {}} ariaLabel="Orden" />
      </TooltipProvider>,
    );
    await userEvent.hover(screen.getByRole("combobox", { name: "Orden" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
