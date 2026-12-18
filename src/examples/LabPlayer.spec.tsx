// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabPlayer, type PlayerProps } from "./LabPlayer";
import { buildLabPlan, defaultData } from "./scenarios";

afterEach(cleanup);

const events = buildLabPlan("paginas", defaultData("paginas")).plan.events;

function setup(over: Partial<PlayerProps> = {}) {
  const fns = { onRestart: vi.fn(), onBack: vi.fn(), onTogglePlay: vi.fn(), onForward: vi.fn(), onGo: vi.fn(), onSpeed: vi.fn() };
  const props: PlayerProps = { events, step: 3, playing: false, speed: 1, summaries: events.map(() => "x"), ...fns, ...over };
  render(<LabPlayer {...props} />);
  return fns;
}

describe("LabPlayer", () => {
  it("cada control tiene nombre accesible y mide 40 px", () => {
    setup();
    for (const name of ["Reiniciar", "Paso atrás", "Reproducir", "Paso adelante"]) {
      expect(screen.getByRole("button", { name }).className).toMatch(/size-10/);
    }
    expect(screen.getByRole("group", { name: "Pasos" })).toBeTruthy();
  });
  it("los botones avisan de lo que se pide", () => {
    const f = setup();
    fireEvent.click(screen.getByRole("button", { name: "Reiniciar" }));
    fireEvent.click(screen.getByRole("button", { name: "Paso atrás" }));
    fireEvent.click(screen.getByRole("button", { name: "Reproducir" }));
    fireEvent.click(screen.getByRole("button", { name: "Paso adelante" }));
    expect([f.onRestart, f.onBack, f.onTogglePlay, f.onForward].map((m) => m.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });
  it("reproduciendo, el botón principal pasa a «Pausar»", () => {
    setup({ playing: true });
    expect(screen.getByRole("button", { name: "Pausar" })).toBeTruthy();
  });
  it("en el principio no se puede ir atrás y en el final no se puede avanzar", () => {
    setup({ step: 0 });
    expect((screen.getByRole("button", { name: "Paso atrás" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    setup({ step: events.length });
    expect((screen.getByRole("button", { name: "Paso adelante" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("la velocidad muestra la activa y cambia a 0,5× / 2×", () => {
    const f = setup({ speed: 1 });
    const group = screen.getByRole("radiogroup", { name: "Velocidad" });
    expect(group.querySelector("[aria-checked=true]")!.textContent).toBe("1×");
    fireEvent.click(screen.getByRole("radio", { name: "Velocidad 2×" }));
    expect(f.onSpeed).toHaveBeenCalledWith(2);
  });
});
