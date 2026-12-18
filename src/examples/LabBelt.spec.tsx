// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LabBelt } from "./LabBelt";

afterEach(cleanup);

describe("LabBelt", () => {
  it("solo se anima mientras se reproduce", () => {
    const { container, rerender } = render(<LabBelt playing={false} />);
    const belt = container.firstElementChild!;
    expect(belt.className).toContain("lab-belt");
    expect(belt.className).not.toContain("lab-belt-run");
    rerender(<LabBelt playing />);
    expect(container.firstElementChild!.className).toContain("lab-belt-run");
  });

  it("es decorativa: oculta a los lectores de pantalla", () => {
    const { container } = render(<LabBelt playing />);
    expect(container.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
  });
});
