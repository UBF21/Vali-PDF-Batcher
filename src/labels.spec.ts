import { describe, expect, it } from "vitest";
import { lotsLabel, startLabel } from "./labels";

describe("labels", () => {
  it("singular y plural", () => {
    expect(lotsLabel(1)).toBe("1 lote");
    expect(lotsLabel(3)).toBe("3 lotes");
    expect(startLabel(1)).toBe("Unir 1 lote");
    expect(startLabel(4)).toBe("Unir 4 lotes");
  });
  it("neutra con 0 lotes", () => {
    expect(startLabel(0)).toBe("Unir");
  });
});
