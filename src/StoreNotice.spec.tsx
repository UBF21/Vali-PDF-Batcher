// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StoreNotice } from "./StoreNotice";

afterEach(cleanup);

describe("StoreNotice", () => {
  it("no muestra nada sin problema", () => {
    const { container } = render(<StoreNotice what="history" issue={null} />);
    expect(container.textContent).toBe("");
  });
  it("describe cada problema según el almacén", () => {
    render(<StoreNotice what="history" issue="corrupt" />);
    expect(screen.getByRole("status").textContent).toMatch(/historial.*dañado/);
    cleanup();
    render(<StoreNotice what="profiles" issue="future" />);
    expect(screen.getByRole("status").textContent).toMatch(/perfiles.*versión más nueva/);
  });
});
