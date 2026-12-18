// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabTimeline, segmentTone } from "./LabTimeline";
import type { PlanEvent } from "./planModel";
import { buildLabPlan, defaultData } from "./scenarios";

afterEach(cleanup);

const events: PlanEvent[] = buildLabPlan("paginas", defaultData("paginas")).plan.events;
const summaries = events.map((_, i) => `resumen ${i + 1}`);

describe("LabTimeline", () => {
  it("es un grupo «Pasos» con un botón de 40 px por evento y nombre «Ir al paso N: resumen»", () => {
    render(<LabTimeline events={events} step={0} summaries={summaries} onGo={() => {}} />);
    expect(screen.getByRole("group", { name: "Pasos" })).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(events.length);
    expect(buttons[0]!.getAttribute("aria-label")).toBe("Ir al paso 1: resumen 1");
    expect(buttons[0]!.className).toContain("h-10");
    // Objetivo táctil: 40 px también de ancho (min-w-10) y la fila envuelve en vez de encoger los segmentos (medido en touch-targets).
    expect(buttons[0]!.className).toContain("min-w-10");
    expect(screen.getByRole("group", { name: /pasos|steps/i }).className).toContain("flex-wrap");
  });
  it("colorea lo alcanzado, deja lo pendiente apagado y agranda solo el actual", () => {
    render(<LabTimeline events={events} step={2} summaries={summaries} onGo={() => {}} />);
    const bars = screen.getAllByRole("button").map((b) => b.querySelector("i")!);
    expect(bars[0]!.className).toContain("bg-primary");
    expect(bars[1]!.className).toContain("scale-y-[1.6]");
    expect(bars[0]!.className).not.toContain("scale-y-[1.6]");
    expect(bars[2]!.className).toContain("bg-foreground/15");
    expect(screen.getAllByRole("button")[1]!.getAttribute("aria-current")).toBe("step");
  });
  it("tocar un segmento pide ir a ese paso (1..N)", () => {
    const onGo = vi.fn();
    render(<LabTimeline events={events} step={0} summaries={summaries} onGo={onGo} />);
    fireEvent.click(screen.getAllByRole("button")[3]!);
    expect(onGo).toHaveBeenCalledWith(4);
  });
  it("segmentTone: colocar primary, sellar success, no cabe y antes warning, excede destructive", () => {
    const seal = (why: "nofit" | "before" | "big" | "last"): PlanEvent => ({ t: "seal", lot: 1, why, acc: 1, bytes: 0 }) as PlanEvent;
    expect(segmentTone(events[0]!)).toBe("bg-primary");
    expect(segmentTone(seal("last"))).toBe("bg-success");
    expect(segmentTone(seal("nofit"))).toBe("bg-warning");
    expect(segmentTone(seal("before"))).toBe("bg-warning");
    expect(segmentTone(seal("big"))).toBe("bg-destructive");
  });
});
