// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const script = readFileSync(resolve(process.cwd(), "public", "theme-init.js"), "utf8");
const run = () => new Function(script)();
const systemDark = (dark: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({ matches: dark && q.includes("dark"), media: q })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.colorScheme = "";
});
afterEach(() => vi.restoreAllMocks());

describe("theme-init.js (tema aplicado antes del primer pintado)", () => {
  it("con «dark» guardado pone la clase dark y el esquema oscuro, aunque el sistema sea claro", () => {
    systemDark(false);
    window.localStorage.setItem("theme", "dark");
    run();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
  it("con «light» guardado no la pone, aunque el sistema sea oscuro", () => {
    systemDark(true);
    window.localStorage.setItem("theme", "light");
    run();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });
  it("sin elección guardada o con «system» sigue al sistema", () => {
    systemDark(true);
    run();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    document.documentElement.className = "";
    window.localStorage.setItem("theme", "system");
    systemDark(false);
    run();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
  it("sin almacenamiento disponible no falla", () => {
    systemDark(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("sin almacenamiento");
    });
    expect(run).not.toThrow();
  });
});
