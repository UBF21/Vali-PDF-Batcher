// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE_ID, allProfiles, rulesOf } from "./profiles";
import { useRunRecorder } from "./useRunRecorder";
import { DEFAULT_SETTINGS, type Finished } from "./types";

afterEach(cleanup);

const finished: Finished = { results: [], cancelled: true, error: null };

describe("useRunRecorder", () => {
  it("registra la unión con el perfil activo y marca «modificado» si las reglas usadas ya no coinciden", () => {
    const add = vi.fn();
    const active = allProfiles([])[0];
    const { result } = renderHook(() => useRunRecorder({ active }, { add }));
    result.current(finished, { startedAt: 5, durationMs: 7, settings: { ...DEFAULT_SETTINGS, destination: "C:/o" }, leftOut: [] });
    expect(add.mock.calls[0][0]).toMatchObject({ outcome: "cancelled", startedAt: 5, durationMs: 7, profile: { id: DEFAULT_PROFILE_ID, name: "Predeterminado", modified: false } });
    result.current(finished, { startedAt: 6, durationMs: 7, settings: { ...DEFAULT_SETTINGS, maxPages: 9 }, leftOut: [] });
    expect(add.mock.calls[1][0].profile.modified).toBe(true);
    expect(add.mock.calls[1][0].rules).toEqual(rulesOf({ ...DEFAULT_SETTINGS, maxPages: 9 }));
    expect(add.mock.calls[0][0].id).not.toBe(add.mock.calls[1][0].id);
  });
});
