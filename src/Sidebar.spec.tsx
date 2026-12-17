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

function setup(view: View = "batch", running = false, open = true, historyCount = 0, watching: { folder: string; onStop: () => void } | null = null) {
  const onNavigate = vi.fn();
  render(
    <TooltipProvider>
      <SidebarProvider open={open}>
        <AppSidebar view={view} onNavigate={onNavigate} running={running} historyCount={historyCount} watching={watching} />
      </SidebarProvider>
    </TooltipProvider>,
  );
  return { onNavigate, user: userEvent.setup() };
}

describe("AppSidebar", () => {
  it("ofrece Lotes, Perfiles, Historial, Vigilancia, Ajustes y Ayuda (con Ctrl+1, 3, 4, 6, 5 y 2)", () => {
    setup();
    expect(screen.getByRole("button", { name: /Vigilancia/ }).textContent).toContain("Ctrl 6");
    const labels = ["Lotes", "Perfiles", "Historial", "Vigilancia", "Ajustes", "Ayuda"];
    const names = screen.getAllByRole("button").map((b) => labels.find((l) => b.textContent?.startsWith(l)));
    expect(names.filter(Boolean)).toEqual(labels);
  });

  it("agrupa en una navegación con nombre y marca la sección actual con aria-current", () => {
    setup("history");
    expect(screen.getByRole("navigation", { name: "Secciones" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Historial/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: /Lotes/ }).getAttribute("aria-current")).toBeNull();
  });

  it("muestra los atajos y el número de ejecuciones solo si hay alguna", () => {
    setup("batch", false, true, 7);
    expect(screen.getByRole("button", { name: /Historial/ }).textContent).toContain("7");
    expect(screen.getByRole("button", { name: /Perfiles/ }).textContent).toContain("Ctrl 3");
    cleanup();
    setup();
    expect(screen.getByRole("button", { name: /Historial/ }).textContent).not.toMatch(/d+Ctrl/);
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

describe("AppSidebar plegada", () => {
  it("las etiquetas de grupo no interceptan el puntero (la de «Soporte» se solapaba con «Historial» y impedía pulsarlo)", () => {
    setup("batch", false, false);
    const labels = document.querySelectorAll("[data-slot=sidebar-group-label]");
    expect(labels.length).toBe(2);
    for (const label of labels) expect(label.className).toContain("group-data-[collapsible=icon]:pointer-events-none");
  });

  it("con la carpeta vigilada activa muestra el indicador permanente con «Detener» y lleva a la vista", async () => {
    const onStop = vi.fn();
    const { onNavigate, user } = setup("batch", false, true, 0, { folder: "C:\Entrada", onStop });
    expect(screen.getByText("Vigilando: C:\Entrada")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Detener" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Vigilando: C:\Entrada" }));
    expect(onNavigate).toHaveBeenCalledWith("watch");
    cleanup();
    setup();
    expect(screen.queryByText(/Vigilando/)).toBeNull();
  });
});
