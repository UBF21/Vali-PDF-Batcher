// Doble de IntersectionObserver para las pruebas (jsdom no lo trae): los elementos empiezan fuera de vista y la
// prueba decide cuándo entran o salen con `MockIO.show` / `MockIO.hide`.
import { act } from "@testing-library/react";
import { vi } from "vitest";

export class MockIO {
  static all: MockIO[] = [];
  static options: IntersectionObserverInit[] = [];
  private els = new Set<Element>();
  constructor(
    private cb: IntersectionObserverCallback,
    opts?: IntersectionObserverInit,
  ) {
    MockIO.all.push(this);
    MockIO.options.push(opts ?? {});
  }
  observe = (el: Element) => void this.els.add(el);
  unobserve = (el: Element) => void this.els.delete(el);
  disconnect = () => this.els.clear();
  takeRecords = () => [];
  private fire(el: Element, isIntersecting: boolean) {
    if (this.els.has(el)) this.cb([{ target: el, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  static set(el: Element, visible: boolean) {
    act(() => MockIO.all.forEach((io) => io.fire(el, visible)));
  }
  static show = (...els: Element[]) => els.forEach((e) => MockIO.set(e, true));
  static hide = (...els: Element[]) => els.forEach((e) => MockIO.set(e, false));
  static install() {
    MockIO.all = [];
    MockIO.options = [];
    vi.stubGlobal("IntersectionObserver", MockIO);
  }
}
