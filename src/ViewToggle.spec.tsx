// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ViewToggle } from "./ViewToggle";

afterEach(cleanup);

describe("ViewToggle", () => {
  it("es un grupo «Vista» con Lista y Miniaturas y marca la activa", () => {
    render(<ViewToggle value="thumbs" onChange={() => undefined} />);
    expect(screen.getByRole("radiogroup", { name: "Vista" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Miniaturas" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Lista" }).getAttribute("aria-checked")).toBe("false");
  });
  it("cambia al pulsar la otra y no avisa si se pulsa la activa", async () => {
    const onChange = vi.fn();
    render(<ViewToggle value="list" onChange={onChange} />);
    await userEvent.click(screen.getByRole("radio", { name: "Lista" }));
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("radio", { name: "Miniaturas" }));
    expect(onChange).toHaveBeenCalledWith("thumbs");
  });
  it("las flechas del teclado mueven la selección", async () => {
    const onChange = vi.fn();
    render(<ViewToggle value="list" onChange={onChange} />);
    screen.getByRole("radio", { name: "Lista" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("thumbs"));
  });
});
