// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuButton } from "./MenuButton";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

beforeEach(() => {
  // Los tooltips de Radix miden con ResizeObserver, que jsdom no trae.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function State() {
  return <span data-testid="estado">{useSidebar().state}</span>;
}

describe("MenuButton", () => {
  it("tiene nombre accesible y pliega o expande el menú", async () => {
    render(
      <TooltipProvider>
        <SidebarProvider defaultOpen={false}>
          <MenuButton />
          <State />
        </SidebarProvider>
      </TooltipProvider>,
    );
    expect(screen.getByTestId("estado").textContent).toBe("collapsed");
    await userEvent.click(screen.getByRole("button", { name: "Plegar o expandir el menú" }));
    expect(screen.getByTestId("estado").textContent).toBe("expanded");
  });
});
