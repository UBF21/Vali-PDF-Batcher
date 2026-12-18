// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DocTopicView } from "./DocTopicView";
import { DOCS, topicById } from "./docsContent";

vi.mock("@number-flow/react", () => ({ default: ({ value }: { value: number }) => <span>{String(value)}</span> }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const ejemplos = () => topicById("ejemplos")!;
const around = () => {
  const i = DOCS.findIndex((t) => t.id === "ejemplos");
  return { prev: DOCS[i - 1]!, next: DOCS[i + 1]! };
};

describe("DocTopicView", () => {
  it("un tema normal usa el ancho de siempre y pinta sus puntos", () => {
    const topic = topicById("limites")!;
    const { container } = render(<DocTopicView topic={topic} prev={null} next={null} onGo={() => {}} />);
    expect(container.querySelector("article")?.className).toContain("max-w-3xl");
    expect(screen.getByText(topic.points![0]!.title)).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Laboratorio de ejemplos/ })).toBeNull();
  });

  it("el tema de ejemplos usa max-w-5xl, conserva el encabezado y muestra el esqueleto mientras carga", () => {
    const { container } = render(<DocTopicView topic={ejemplos()} {...around()} onGo={() => {}} />);
    expect(container.querySelector("article")?.className).toContain("max-w-5xl");
    expect(container.querySelector("article")?.className).not.toContain("max-w-3xl");
    expect(screen.getByRole("heading", { level: 2, name: "Ejemplos de lotes" })).toBeTruthy();
    expect(screen.getByText(ejemplos().lead)).toBeTruthy();
    expect(screen.getByRole("status", { name: "Cargando el laboratorio de ejemplos" })).toBeTruthy();
  });

  it("carga el laboratorio en lugar de pasos o puntos", async () => {
    render(<DocTopicView topic={ejemplos()} {...around()} onGo={() => {}} />);
    expect(await screen.findByRole("region", { name: /Laboratorio de ejemplos de lotes/ })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Cargando el laboratorio de ejemplos" })).toBeNull();
    expect(screen.getByRole("tablist", { name: "Escenarios" })).toBeTruthy();
  });

  it("el pie con anterior y siguiente sigue funcionando en el tema de ejemplos", async () => {
    const onGo = vi.fn();
    const { prev, next } = around();
    render(<DocTopicView topic={ejemplos()} prev={prev} next={next} onGo={onGo} />);
    await userEvent.click(screen.getByRole("button", { name: prev.title }));
    await userEvent.click(screen.getByRole("button", { name: next.title }));
    expect(onGo.mock.calls).toEqual([["limites"], ["orden"]]);
    await screen.findByRole("region", { name: /Laboratorio de ejemplos de lotes/ });
  });
});
