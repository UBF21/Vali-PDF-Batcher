// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme }) }));
import { ThemeMenu } from "./ThemeMenu";

afterEach(cleanup);

describe("ThemeMenu", () => {
  it("ofrece Automático, Claro y Oscuro y aplica la elegida", async () => {
    render(<ThemeMenu />);
    await userEvent.click(screen.getByRole("button", { name: "Apariencia" }));
    expect(screen.getByText("Sigue a tu sistema")).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: /Claro/ }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Oscuro/ }));
    expect(setTheme).toHaveBeenCalledWith("dark");
  });
});
