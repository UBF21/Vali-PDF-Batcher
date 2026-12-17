// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RunPhases } from "./RunPhases";

afterEach(cleanup);
const states = () => screen.getAllByRole("listitem").map((li) => li.getAttribute("data-state"));

describe("RunPhases", () => {
  it("Analizar, Agrupar, Unir y Guardar en ese orden; la actual es el paso en curso", () => {
    render(<RunPhases current={2} paused={false} />);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Analizar", "Agrupar", "Unir", "Guardar"]);
    expect(states()).toEqual(["done", "done", "active", "pending"]);
    expect(screen.getByRole("listitem", { current: "step" }).textContent).toBe("Unir");
  });
  it("sin noticias del motor todo espera; en el cierre (4) todo está hecho", () => {
    const { rerender } = render(<RunPhases current={-1} paused={false} />);
    expect(states()).toEqual(["pending", "pending", "pending", "pending"]);
    rerender(<RunPhases current={4} paused={false} />);
    expect(states()).toEqual(["done", "done", "done", "done"]);
  });
  it("insignias de 32 px y conectores de 32 px como la referencia; la marca de hecho entra con popi", () => {
    const { container } = render(<RunPhases current={1} paused={false} />);
    expect([...container.querySelectorAll("[data-slot=phase-badge]")].every((b) => /\bsize-8\b/.test(b.className))).toBe(true);
    expect([...container.querySelectorAll("[data-slot=phase-link]")].every((b) => /\bw-8\b/.test(b.className))).toBe(true);
    expect(container.querySelectorAll("[data-slot=phase-link]")).toHaveLength(3);
    expect(container.querySelector("[data-state=done] .run-popi")).not.toBeNull();
  });
  it("en pausa la fase actual no gira", () => {
    const { container } = render(<RunPhases current={2} paused />);
    expect(container.querySelector("[data-state=active] .animate-spin, [data-state=active] [class*=animate-spin]")).toBeNull();
  });
});
