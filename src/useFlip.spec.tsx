// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FLIP_MAX, useFlip } from "./useFlip";

afterEach(cleanup);

/** jsdom no maqueta: cada fila mide 40 px y su `offsetTop` sale de su posición en la lista. */
Object.defineProperty(HTMLElement.prototype, "offsetTop", {
  configurable: true,
  get(this: HTMLElement) {
    return this.parentElement ? [...this.parentElement.children].indexOf(this) * 40 : 0;
  },
});

function List({ keys, reduced = false }: { keys: string[]; reduced?: boolean }) {
  const ref = useRef<HTMLUListElement | null>(null);
  useFlip(ref, keys.join(","), reduced, 200);
  return (
    <ul ref={ref}>
      {keys.map((k) => (
        <li key={k} data-key={k}>
          {k}
        </li>
      ))}
    </ul>
  );
}

const spyAnimate = () => {
  const calls: { key: string; frames: Keyframe[]; opts: KeyframeAnimationOptions }[] = [];
  HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions) {
    calls.push({ key: this.dataset.key ?? "", frames, opts });
    return {} as Animation;
  }) as never;
  return calls;
};

describe("useFlip", () => {
  it("al montar no anima nada (no hay posición anterior)", () => {
    const calls = spyAnimate();
    render(<List keys={["a", "b", "c"]} />);
    expect(calls).toHaveLength(0);
  });
  it("al reordenar, cada fila que cambió de sitio sale de su posición anterior y la nueva entra desde arriba", () => {
    const calls = spyAnimate();
    const { rerender } = render(<List keys={["a", "b", "c"]} />);
    rerender(<List keys={["d", "a", "b", "c"]} />);
    const byKey = Object.fromEntries(calls.map((c) => [c.key, c]));
    expect(byKey.d.frames[0]).toEqual({ opacity: 0, transform: "translateY(-8px)" });
    expect(byKey.a.frames[0]).toEqual({ transform: "translateY(-40px)" });
    expect(byKey.c.frames[0]).toEqual({ transform: "translateY(-40px)" });
    expect(calls.every((c) => c.opts.duration === 200 && c.opts.easing === "cubic-bezier(.16,1,.3,1)")).toBe(true);
  });
  it("la fila que no se movió no se anima", () => {
    const calls = spyAnimate();
    const { rerender } = render(<List keys={["a", "b", "c"]} />);
    rerender(<List keys={["b", "a", "c"]} />);
    expect(calls.map((c) => c.key).sort()).toEqual(["a", "b"]);
  });
  it("sin cambio de orden no mide ni anima aunque se vuelva a pintar", () => {
    const calls = spyAnimate();
    const { rerender } = render(<List keys={["a", "b"]} />);
    rerender(<List keys={["a", "b"]} />);
    expect(calls).toHaveLength(0);
  });
  it("con movimiento reducido no anima, pero sigue anotando las posiciones", () => {
    const calls = spyAnimate();
    const { rerender } = render(<List keys={["a", "b"]} reduced />);
    rerender(<List keys={["b", "a"]} reduced />);
    expect(calls).toHaveLength(0);
  });
  it(`solo se animan las ${FLIP_MAX} primeras filas`, () => {
    const calls = spyAnimate();
    const keys = Array.from({ length: FLIP_MAX + 10 }, (_, i) => `k${i}`);
    const { rerender } = render(<List keys={keys} />);
    rerender(<List keys={["nuevo", ...keys]} />);
    expect(calls.length).toBe(FLIP_MAX);
  });
});
