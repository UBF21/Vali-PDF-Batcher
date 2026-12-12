// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDupePanel } from "./useDupePanel";

describe("useDupePanel", () => {
  it("empieza cerrado, show abre (con o sin objetivo) y setOpen cierra", () => {
    const { result } = renderHook(() => useDupePanel());
    expect(result.current).toMatchObject({ open: false, target: null });
    act(() => result.current.show("C:/a.pdf"));
    expect(result.current).toMatchObject({ open: true, target: "C:/a.pdf" });
    act(() => result.current.setOpen(false));
    expect(result.current.open).toBe(false);
    act(() => result.current.show());
    expect(result.current).toMatchObject({ open: true, target: null });
  });
});
