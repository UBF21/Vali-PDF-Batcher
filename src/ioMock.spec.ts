// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockIO } from "./ioMock";

afterEach(() => vi.unstubAllGlobals());

describe("MockIO (doble de IntersectionObserver para las pruebas)", () => {
  it("avisa solo de los elementos observados y deja de avisar tras unobserve", () => {
    MockIO.install();
    const seen: boolean[] = [];
    const io = new IntersectionObserver((entries) => entries.forEach((e) => seen.push(e.isIntersecting)));
    const el = document.createElement("div");
    MockIO.show(el);
    expect(seen).toEqual([]);
    io.observe(el);
    MockIO.show(el);
    MockIO.hide(el);
    expect(seen).toEqual([true, false]);
    io.unobserve(el);
    MockIO.show(el);
    expect(seen).toEqual([true, false]);
  });
});
