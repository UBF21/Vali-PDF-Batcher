import { afterEach, describe, expect, it, vi } from "vitest";
import { CANCEL_GRACE_MS, clockSeconds, createRunControl, isStopped, markClock } from "./runControl";

afterEach(() => vi.useRealTimers());

describe("runControl · pausa", () => {
  it("pausar con el motor aceptándolo deja paused=true y reanudar lo devuelve a false", async () => {
    const c = createRunControl();
    const onPause = vi.fn(async () => true);
    await c.togglePause(onPause);
    expect(onPause).toHaveBeenLastCalledWith(true);
    expect(c.get()).toMatchObject({ paused: true, pausing: false });
    await c.togglePause(onPause);
    expect(onPause).toHaveBeenLastCalledWith(false);
    expect(c.get().paused).toBe(false);
  });

  it("si el motor rechaza la pausa, el estado no cambia", async () => {
    const c = createRunControl();
    await c.togglePause(async () => false);
    expect(c.get()).toMatchObject({ paused: false, pausing: false });
  });

  it("mientras la orden está en vuelo, pausing=true", async () => {
    const c = createRunControl();
    let done: (v: boolean) => void = () => undefined;
    const p = c.togglePause(() => new Promise<boolean>((r) => (done = r)));
    expect(c.get().pausing).toBe(true);
    done(true);
    await p;
    expect(c.get().pausing).toBe(false);
  });

  it("el estado sobrevive a quien lo muestra: otro lector ve la pausa (cambio de vista)", async () => {
    const c = createRunControl();
    await c.togglePause(async () => true);
    const seen: boolean[] = [];
    const un = c.subscribe(() => seen.push(c.get().paused));
    expect(c.get().paused).toBe(true);
    await c.togglePause(async () => true);
    un();
    expect(seen.at(-1)).toBe(false);
  });

  it("reset empieza una corrida nueva sin pausa ni cancelación", async () => {
    const c = createRunControl();
    await c.togglePause(async () => true);
    await c.cancel(async () => true);
    c.reset();
    expect(c.get()).toEqual({ paused: false, pausing: false, cancelling: false, stalled: false });
  });
});

describe("runControl · cancelar", () => {
  it("cancelar deja cancelling=true; si el motor la rechaza vuelve a ofrecerse", async () => {
    const c = createRunControl();
    await c.cancel(async () => false);
    expect(c.get().cancelling).toBe(false);
  });

  it("si el resultado no llega en el plazo, se marca stalled y se vuelve a ofrecer", async () => {
    vi.useFakeTimers();
    const c = createRunControl();
    await c.cancel(async () => true);
    expect(c.get().cancelling).toBe(true);
    vi.advanceTimersByTime(CANCEL_GRACE_MS);
    expect(c.get()).toMatchObject({ cancelling: false, stalled: true });
  });

  it("reset desarma el plazo de la cancelación anterior", async () => {
    vi.useFakeTimers();
    const c = createRunControl();
    await c.cancel(async () => true);
    c.reset();
    vi.advanceTimersByTime(CANCEL_GRACE_MS);
    expect(c.get().stalled).toBe(false);
  });
});

describe("runControl · reloj", () => {
  it("descuenta el tiempo detenido, también el tramo en curso", () => {
    let c = { began: 0, stoppedMs: 0, stoppedSince: null as number | null };
    expect(clockSeconds(c, 5000)).toBe(5);
    c = markClock(c, true, 5000);
    expect(clockSeconds(c, 9000)).toBe(5);
    c = markClock(c, false, 9000);
    expect(clockSeconds(c, 12000)).toBe(8);
  });

  it("repetir la misma marca no cambia nada (el panel la repite al volver a montarse)", () => {
    const a = markClock({ began: 0, stoppedMs: 0, stoppedSince: null }, true, 1000);
    expect(markClock(a, true, 4000)).toBe(a);
    const b = markClock(a, false, 2000);
    expect(markClock(b, false, 3000)).toBe(b);
  });

  it("el reloj se detiene solo con la pausa pedida Y confirmada por el motor, y reset lo pone a cero", async () => {
    let t = 0;
    const c = createRunControl(() => t);
    c.reset();
    t = 3000;
    expect(c.elapsedSeconds()).toBe(3);
    c.noteEngine(false);
    await c.togglePause(async () => true);
    t = 5000;
    expect(c.elapsedSeconds()).toBe(5);
    c.noteEngine(true);
    t = 10000;
    expect(c.elapsedSeconds()).toBe(5);
    await c.togglePause(async () => true);
    t = 11000;
    expect(c.elapsedSeconds()).toBe(6);
    c.reset();
    t = 13000;
    expect(c.elapsedSeconds()).toBe(2);
  });

  it("sin reset, el reloj arranca en la primera lectura y anotar al motor no consulta la hora", () => {
    const now = vi.fn(() => 7000);
    const c = createRunControl(now);
    c.noteEngine(false);
    c.noteEngine(true);
    expect(now).not.toHaveBeenCalled();
    expect(c.elapsedSeconds()).toBe(0);
  });

  it("isStopped: pausa pedida y confirmada; sin dato del motor basta la orden aceptada", () => {
    expect(isStopped(true, true)).toBe(true);
    expect(isStopped(true, false)).toBe(false);
    expect(isStopped(true, undefined)).toBe(true);
    expect(isStopped(false, true)).toBe(false);
  });
});
