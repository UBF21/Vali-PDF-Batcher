// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_FLIGHTS, flyTrail, ripple, type Box } from "./runFlight";

const box = (x: number, y: number): Box => ({ x, y, w: 10, h: 10 });
const opts = { piece: "run-fly", trail: "run-trail", w: 72, h: 90, from: box(0, 0), to: box(100, 50), s0: 0.2, s1: 1, dur: 180, lift: 44, rot: -6 };

let calls: { cls: string; frames: Keyframe[]; timing: KeyframeAnimationOptions }[] = [];
const fakeAnimate = () => {
  calls = [];
  HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    calls.push({ cls: this.className, frames, timing });
    return { finished: Promise.resolve(), onfinish: null, oncancel: null } as unknown as Animation;
  }) as never;
};
afterEach(() => (document.body.innerHTML = ""));

describe("flyTrail", () => {
  it("lanza la pieza y tres copias de estela con la duración pedida y 26 ms de escalonado por defecto", () => {
    fakeAnimate();
    const overlay = document.body.appendChild(document.createElement("div"));
    void flyTrail(overlay, opts);
    expect(calls.map((c) => c.cls)).toEqual(["run-fly", "run-trail", "run-trail", "run-trail"]);
    expect(calls.map((c) => c.timing.delay)).toEqual([0, 26, 52, 78]);
    expect(calls.every((c) => c.timing.duration === 180)).toBe(true);
    expect(overlay.querySelector<HTMLElement>(".run-fly")?.style.width).toBe("72px");
  });
  it("con el ritmo acelerado el escalonado de la estela se acorta", () => {
    fakeAnimate();
    const overlay = document.body.appendChild(document.createElement("div"));
    void flyTrail(overlay, { ...opts, dur: 106, stagger: 15 });
    expect(calls.map((c) => c.timing.delay)).toEqual([0, 15, 30, 45]);
    expect(calls[0].timing.duration).toBe(106);
  });
  it("termina en el destino: el último fotograma traslada la distancia entre los centros", () => {
    fakeAnimate();
    void flyTrail(document.body.appendChild(document.createElement("div")), opts);
    expect(String(calls[0].frames[2].transform)).toContain("translate(100px,50px)");
  });
  it(`con ${MAX_FLIGHTS} vuelos ya en el aire no lanza más (la escena no encola el avance)`, () => {
    fakeAnimate();
    const overlay = document.body.appendChild(document.createElement("div"));
    for (let i = 0; i < MAX_FLIGHTS * 4; i++) overlay.appendChild(document.createElement("span"));
    void flyTrail(overlay, opts);
    expect(calls).toHaveLength(0);
  });
});

describe("ripple", () => {
  it("crea una onda centrada en el punto con la duración pedida", () => {
    fakeAnimate();
    const overlay = document.body.appendChild(document.createElement("div"));
    ripple(overlay, "run-rip", box(50, 40), 36, 260, 0.4, 1.8);
    const e = overlay.querySelector<HTMLElement>(".run-rip");
    expect(e?.style.left).toBe("32px");
    expect(e?.style.top).toBe("22px");
    expect(calls[0].timing.duration).toBe(260);
  });
});
