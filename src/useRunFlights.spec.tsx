// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunModel } from "./runModel";
import { useRunFlights } from "./useRunFlights";

afterEach(cleanup);
const base: RunModel = { lots: [], current: null, docsInLot: 0, pagesInLot: 0, docsDone: 0, pending: 0, totalDocs: 3, totalPages: 9, sealed: 0, failed: 0, skipped: 0, sealing: false, docsJoined: 0, pagesJoined: 0, stage: "merge", phase: "merge" };

function Harness({ model, reduced }: { model: RunModel; reduced: boolean }) {
  const root = useRef<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  useRunFlights(root, overlay, model, reduced);
  return (
    <div ref={root}>
      <span data-doc="0" />
      <span data-testid="run-sheet" />
      <div ref={overlay} data-testid="overlay" />
    </div>
  );
}

function Sealed({ model, target = "run-booklet" }: { model: RunModel; target?: string }) {
  const root = useRef<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  useRunFlights(root, overlay, model, false);
  return (
    <div ref={root}>
      <span data-doc="0" />
      <span data-testid={target} />
      <div ref={overlay} data-testid="overlay" />
    </div>
  );
}

describe("useRunFlights", () => {
  it("lanza una hoja con estela por documento nuevo del progreso real", () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve(), onfinish: null, oncancel: null }));
    Element.prototype.animate = animate as never;
    const { rerender, getByTestId } = render(<Harness model={base} reduced={false} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<Harness model={{ ...base, docsDone: 1 }} reduced={false} />);
    expect(animate).toHaveBeenCalledTimes(4);
    expect(getByTestId("overlay").querySelectorAll(".run-fly")).toHaveLength(1);
    expect(getByTestId("overlay").querySelectorAll(".run-trail")).toHaveLength(3);
  });
  it("la hoja vuela 180 ms en el primer lote y 180 / 1,7 = 106 ms en el último (aceleración progresiva)", () => {
    const durations: unknown[] = [];
    Element.prototype.animate = vi.fn((_f: unknown, o: KeyframeAnimationOptions) => {
      durations.push(o.duration);
      return { finished: Promise.resolve(), onfinish: null, oncancel: null };
    }) as never;
    const first = render(<Harness model={{ ...base, pace: 1 }} reduced={false} />);
    first.rerender(<Harness model={{ ...base, pace: 1, docsDone: 1 }} reduced={false} />);
    expect(durations[0]).toBe(180);
    first.unmount();
    durations.length = 0;
    const last = render(<Harness model={{ ...base, pace: 1.7 }} reduced={false} />);
    last.rerender(<Harness model={{ ...base, pace: 1.7, docsDone: 1 }} reduced={false} />);
    expect(durations[0]).toBe(106);
  });
  it("el cuadernillo sellado viaja 260 ms a ×1 y la onda de choque dura 520 ms", async () => {
    const seen: { cls: string; d: unknown }[] = [];
    Element.prototype.animate = vi.fn(function (this: Element, _f: unknown, o: KeyframeAnimationOptions | number) {
      seen.push({ cls: this.className, d: typeof o === "number" ? o : o.duration });
      return { finished: Promise.resolve(), onfinish: null, oncancel: null };
    }) as never;
    function Seal({ model }: { model: RunModel }) {
      const root = useRef<HTMLDivElement | null>(null);
      const overlay = useRef<HTMLDivElement | null>(null);
      useRunFlights(root, overlay, model, false);
      return (
        <div ref={root}>
          <div data-testid="run-card" />
          <span data-testid="run-booklet" />
          <div data-testid="run-rail">
            <i data-lot="1" />
          </div>
          <div ref={overlay} />
        </div>
      );
    }
    const lot1 = { n: 1, pages: 3, docs: 1, bytes: 0, status: "sealed" as const };
    const { rerender } = render(<Seal model={{ ...base, current: lot1, pace: 1 }} />);
    rerender(<Seal model={{ ...base, current: lot1, sealed: 1, pace: 1 }} />);
    expect(seen.find((s) => s.cls === "run-shock")?.d).toBe(520);
    expect(seen.find((s) => s.cls === "run-flybk")?.d).toBe(260);
  });
  it("con movimiento reducido no anima nada", () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const { rerender } = render(<Harness model={base} reduced />);
    rerender(<Harness model={{ ...base, docsDone: 1 }} reduced />);
    expect(animate).not.toHaveBeenCalled();
  });
  it("si el lote entra de golpe y se sella, la hoja vuela al cuadernillo", () => {
    Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve(), onfinish: null, oncancel: null })) as never;
    const { rerender, getByTestId } = render(<Sealed model={base} />);
    rerender(<Sealed model={{ ...base, docsDone: 1, sealing: true }} />);
    expect(getByTestId("overlay").querySelectorAll(".run-fly")).toHaveLength(1);
  });
  it("un lote fallido no lanza hojas aunque el motor haya pasado por sus documentos", () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve(), onfinish: null, oncancel: null }));
    Element.prototype.animate = animate as never;
    const failed = { n: 1, pages: 3, docs: 1, bytes: 0, status: "failed" as const };
    const { rerender } = render(<Sealed model={base} target="run-stack" />);
    rerender(<Sealed model={{ ...base, docsDone: 1, current: failed }} target="run-stack" />);
    expect(animate).not.toHaveBeenCalled();
  });
});
