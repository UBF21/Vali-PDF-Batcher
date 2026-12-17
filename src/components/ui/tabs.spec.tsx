// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

afterEach(cleanup);

describe("Tabs: objetivo táctil ≥ 40 px (P10)", () => {
  it("cada pestaña mide al menos 40 px de alto y la lista crece con ellas (40 + 3 px de relleno arriba y abajo)", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    for (const tab of screen.getAllByRole("tab")) {
      const cls = tab.className.split(/\s+/);
      expect(cls).toContain("min-h-10");
      expect(cls.some((c) => c.startsWith("h-"))).toBe(false);
    }
    const list = screen.getByRole("tablist").className.split(/\s+/);
    expect(list).toContain("group-data-horizontal/tabs:min-h-[46px]");
    expect(list).toContain("p-[3px]");
  });
});
