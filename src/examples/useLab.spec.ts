// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STEP_MS, useLab } from "./useLab";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => renderHook(() => useLab());
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("useLab: datos y derivados", () => {
  it("parte en «Por páginas» con los datos del escenario y deriva el plan y la reproducción", () => {
    const { result } = setup();
    expect(result.current.tab).toBe("paginas");
    expect(result.current.data.vals).toEqual([10, 8, 9, 3, 20, 5]);
    expect(result.current.labPlan.plan.events.length).toBeGreaterThan(0);
    expect(result.current.replay.step).toBe(0);
    expect(result.current.replay.total).toBe(result.current.labPlan.plan.events.length);
  });
  it("conserva los datos de cada pestaña al cambiar y volver; «Restablecer» solo toca la activa", () => {
    const { result } = setup();
    act(() => result.current.stepCap(1));
    act(() => result.current.setTab("ultimo"));
    act(() => result.current.stepCap(-1));
    act(() => result.current.setTab("paginas"));
    expect(result.current.data.cap).toBe(30);
    act(() => result.current.reset());
    expect(result.current.data.cap).toBe(25);
    act(() => result.current.setTab("ultimo"));
    expect(result.current.data.cap).toBe(20);
  });
  it("cambiar de pestaña detiene, vuelve al paso 0 y limpia la selección", () => {
    const { result } = setup();
    act(() => result.current.select(2));
    act(() => result.current.next());
    act(() => result.current.togglePlay());
    act(() => result.current.setTab("peso"));
    expect(result.current).toMatchObject({ selected: null, step: 0, playing: false });
  });
  it("tocar una tarjeta la selecciona y volver a tocarla la deselecciona, sin tocar el paso", () => {
    const { result } = setup();
    act(() => result.current.next());
    act(() => result.current.select(1));
    expect(result.current.selected).toBe(1);
    expect(result.current.step).toBe(1);
    act(() => result.current.select(1));
    expect(result.current.selected).toBeNull();
  });
});

describe("useLab: ediciones", () => {
  it("cualquier cambio de datos detiene la reproducción y vuelve al paso 0", () => {
    const { result } = setup();
    act(() => result.current.next());
    act(() => result.current.togglePlay());
    act(() => result.current.stepDoc(0, 1));
    expect(result.current).toMatchObject({ step: 0, playing: false });
    expect(result.current.data.vals[0]).toBe(11);
    act(() => result.current.goTo(3));
    act(() => result.current.setDoc(1, 50));
    expect(result.current.step).toBe(0);
    act(() => result.current.goTo(2));
    act(() => result.current.suggest());
    expect(result.current.data.cap).toBe(30);
    expect(result.current.step).toBe(0);
  });
  it("una edición sin efecto (añadir con 8, quitar con 1) no mueve el paso", () => {
    const { result } = setup();
    for (let i = 0; i < 4; i++) act(() => result.current.addDoc());
    expect(result.current.data.vals).toHaveLength(8);
    act(() => result.current.goTo(2));
    act(() => result.current.addDoc());
    expect(result.current.data.vals).toHaveLength(8);
    expect(result.current.step).toBe(2);
  });
  it("quitar limpia la selección; el tope la conserva", () => {
    const { result } = setup();
    act(() => result.current.select(1));
    act(() => result.current.stepCap(1));
    expect(result.current.selected).toBe(1);
    act(() => result.current.removeDoc(1));
    expect(result.current.selected).toBeNull();
    expect(result.current.data.vals).toHaveLength(5);
  });
  it("«Aleatorio» usa la semilla visible y la sube de 1 en 1; es determinista", () => {
    const a = setup();
    const b = setup();
    expect(a.result.current.seed).toBe(1);
    act(() => a.result.current.random());
    act(() => b.result.current.random());
    expect(a.result.current.seed).toBe(2);
    expect(a.result.current.data.vals).toHaveLength(6);
    expect(a.result.current.data.vals).toEqual(b.result.current.data.vals);
    const first = a.result.current.data.vals;
    act(() => a.result.current.random());
    expect(a.result.current.data.vals).not.toEqual(first);
  });
  it("el interruptor «Adelantar» cambia `look` y detiene", () => {
    const { result } = renderHook(() => useLab("adelantar"));
    act(() => result.current.goTo(2));
    act(() => result.current.setLook(false));
    expect(result.current.data.look).toBe(false);
    expect(result.current.step).toBe(0);
  });
});

describe("useLab: reproductor", () => {
  it("avanza un paso cada 1500 ms a 1× y a 2× cada 750 ms", () => {
    const { result } = setup();
    act(() => result.current.togglePlay());
    tick(STEP_MS);
    expect(result.current.step).toBe(1);
    act(() => result.current.setSpeed(2));
    tick(750);
    expect(result.current.step).toBe(2);
    act(() => result.current.setSpeed(0.5));
    tick(2999);
    expect(result.current.step).toBe(2);
    tick(1);
    expect(result.current.step).toBe(3);
  });
  it("se detiene en el último paso y reproducir en el final reinicia", () => {
    const { result } = setup();
    const total = result.current.replay.total;
    act(() => result.current.togglePlay());
    tick(STEP_MS * (total + 3));
    expect(result.current).toMatchObject({ step: total, playing: false });
    act(() => result.current.togglePlay());
    expect(result.current).toMatchObject({ step: 0, playing: true });
  });
  it("atrás, adelante y saltos detienen y se acotan a 0..total", () => {
    const { result } = setup();
    const total = result.current.replay.total;
    act(() => result.current.togglePlay());
    act(() => result.current.next());
    expect(result.current).toMatchObject({ step: 1, playing: false });
    act(() => result.current.prev());
    act(() => result.current.prev());
    expect(result.current.step).toBe(0);
    act(() => result.current.end());
    act(() => result.current.next());
    expect(result.current.step).toBe(total);
    act(() => result.current.restart());
    expect(result.current.step).toBe(0);
  });
  it("pausa al ocultarse la ventana", () => {
    const { result } = setup();
    act(() => result.current.togglePlay());
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    expect(result.current.playing).toBe(false);
  });
  it("limpia el temporizador al desmontar", () => {
    const { result, unmount } = setup();
    act(() => result.current.togglePlay());
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
