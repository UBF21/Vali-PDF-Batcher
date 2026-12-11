// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isOn } from "./testUi";

const el = (attrs: Record<string, string>) => {
  const e = document.createElement("button");
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

describe("isOn", () => {
  it("reconoce interruptores, casillas y chips activados de Radix", () => {
    expect(isOn(el({ "aria-checked": "true" }))).toBe(true);
    expect(isOn(el({ "data-state": "on" }))).toBe(true);
    expect(isOn(el({ "data-state": "checked" }))).toBe(true);
  });
  it("lo demás es apagado", () => {
    expect(isOn(el({ "aria-checked": "false", "data-state": "unchecked" }))).toBe(false);
    expect(isOn(el({}))).toBe(false);
  });
});
