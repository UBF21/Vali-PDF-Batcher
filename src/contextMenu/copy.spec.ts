// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./copy";

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
  document.execCommand = undefined as never;
});

describe("copyText", () => {
  it("usa el portapapeles del navegador", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    expect(await copyText("C:/in/a.pdf")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("C:/in/a.pdf");
  });

  it("si se deniega, prueba el respaldo y devuelve su resultado", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("denegado")) }, configurable: true });
    document.execCommand = vi.fn(() => true);
    expect(await copyText("x")).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("si todo falla devuelve false (no lanza)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    document.execCommand = vi.fn(() => false);
    expect(await copyText("x")).toBe(false);
    document.execCommand = vi.fn(() => {
      throw new Error("sin soporte");
    });
    expect(await copyText("x")).toBe(false);
  });
});
