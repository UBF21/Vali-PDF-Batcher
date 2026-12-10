// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppSidebar, type View } from "./Sidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

beforeEach(() => {
  // Los tooltips de Radix miden con ResizeObserver, que jsdom no trae.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom no trae matchMedia; la barra lo usa para saber si la ventana es angosta.
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

function setup(view: View = "batch", running = false, open = true) {
  const onNavigate = vi.fn();
  render(
    <TooltipProvider>
      <SidebarProvider open={open}>
        <AppSidebar view={view} onNavigate={onNavigate} running={running} />
      </SidebarProvider>
    </TooltipProvider>,
  );
  return { onNavigate, user: userEvent.setup() };
}

describe("AppSidebar", () => {
  it("ofrece Lotes, Ayuda, Perfiles e Historial, en el orden de Ctrl+1 a Ctrl+4", () => {
    setup();
    const names = screen.getAllByRole("button").map((b) => b.textContent?.trim());
    expect(names.filter((n) => ["Lotes", "Ayuda", "Perfiles", "Historial"].includes(n ?? ""))).toEqual(["Lotes", "Ayuda", "Perfiles", "Historial"]);
  });

  it("marca como activas las vistas de perfiles e historial y navega a ellas", async () => {
    const { user, onNavigate } = setup("profiles");
    expect(screen.getByRole("button", { name: "Perfiles" }).getAttribute("data-active")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Historial" }));
    expect(onNavigate).toHaveBeenCalledWith("history");
    await user.click(screen.getByRole("button", { name: "Perfiles" }));
    expect(onNavigate).toHaveBeenLastCalledWith("profiles");
  });

  it("marca como activa la vista actual", () => {
    setup("docs");
    expect(screen.getByRole("button", { name: "Ayuda" }).getAttribute("data-active")).toBe("true");
    expect(screen.getByRole("button", { name: "Lotes" }).getAttribute("data-active")).toBe("false");
  });

  it("navega al hacer clic", async () => {
    const { user, onNavigate } = setup("batch");
    await user.click(screen.getByRole("button", { name: "Ayuda" }));
    expect(onNavigate).toHaveBeenCalledWith("docs");
    await user.click(screen.getByRole("button", { name: "Lotes" }));
    expect(onNavigate).toHaveBeenLastCalledWith("batch");
  });

  it("indica cuando se están uniendo lotes", () => {
    setup("batch", true);
    expect(screen.getByText("Uniendo…")).toBeTruthy();
  });

  it("plegada sigue teniendo los botones accesibles por nombre", () => {
    setup("batch", false, false);
    expect(screen.getByRole("button", { name: "Lotes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ayuda" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Perfiles" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Historial" })).toBeTruthy();
  });
});
