// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LabNarration } from "./LabNarration";
import { narrate } from "./narration";
import { buildLabPlan, defaultData } from "./scenarios";

afterEach(cleanup);

const p = buildLabPlan("adelantar", defaultData("adelantar"));
const ctx = { docs: p.docs, unit: p.unit, cap: p.cap, eff: p.eff };

describe("LabNarration", () => {
  it("es la región viva cortés con «Paso n / N», la frase y las teclas", () => {
    render(<LabNarration step={1} total={p.plan.events.length} narration={narrate(p.plan.events[0]!, ctx)} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain(`Paso 1 / ${p.plan.events.length}`);
    expect(status.textContent).toContain("A (30 pág.) entra al lote 1: lleva 30 de 50.");
    expect(status.querySelectorAll("kbd")).toHaveLength(3);
    expect(screen.getByText("Espacio")).toBeTruthy();
  });
  it("el paso 0 trae la invitación", () => {
    render(<LabNarration step={0} total={5} narration={narrate(null, ctx)} />);
    expect(screen.getByRole("status").textContent).toContain("Paso 0 / 5");
    expect(screen.getByRole("status").textContent).toContain("Pulsa Reproducir");
  });
  it("incluye la frase adelantada (`then`) tras la principal", () => {
    const i = p.plan.events.findIndex((e) => e.t === "place" && e.jump);
    render(<LabNarration step={i + 1} total={p.plan.events.length} narration={narrate(p.plan.events[i]!, ctx)} />);
    expect(screen.getByRole("status").textContent).toMatch(/entra al lote \d+: lleva .* Adelantado: se salta/);
  });
  it("no hay otra región viva en el componente", () => {
    const { container } = render(<LabNarration step={0} total={5} narration={narrate(null, ctx)} />);
    expect(container.querySelectorAll("[aria-live]")).toHaveLength(1);
  });
});
