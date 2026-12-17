// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Cb = (p: unknown) => void;
const subs = vi.hoisted(() => ({ state: [] as Cb[], batch: [] as Cb[], notice: [] as Cb[], un: vi.fn() }));
vi.mock("../api", () => ({
  onWatchState: (cb: Cb) => (subs.state.push(cb), Promise.resolve(subs.un)),
  onWatchBatch: (cb: Cb) => (subs.batch.push(cb), Promise.resolve(subs.un)),
  onWatchNotice: (cb: Cb) => (subs.notice.push(cb), Promise.resolve(subs.un)),
}));

import { useWatchEvents } from "./useWatchEvents";

describe("useWatchEvents", () => {
  it("entrega cada evento al manejador vigente y deja de escuchar al desmontar", async () => {
    const first = { onState: vi.fn(), onBatch: vi.fn(), onNotice: vi.fn() };
    const { rerender, unmount } = renderHook((h) => useWatchEvents(h), { initialProps: first });
    const second = { onState: vi.fn(), onBatch: vi.fn(), onNotice: vi.fn() };
    rerender(second);
    subs.state[0]({ phase: "idle" });
    subs.batch[0]({ runId: "w" });
    subs.notice[0]({ kind: "overflow", paths: [] });
    expect(first.onState).not.toHaveBeenCalled();
    expect(second.onState).toHaveBeenCalledWith({ phase: "idle" });
    expect(second.onBatch).toHaveBeenCalledWith({ runId: "w" });
    expect(second.onNotice).toHaveBeenCalledWith({ kind: "overflow", paths: [] });
    unmount();
    await vi.waitFor(() => expect(subs.un).toHaveBeenCalledTimes(3));
    subs.state[0]({ phase: "settling" });
    expect(second.onState).toHaveBeenCalledTimes(1);
  });
});
