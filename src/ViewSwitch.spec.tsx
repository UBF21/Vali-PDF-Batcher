// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ViewSwitch } from "./ViewSwitch";
import { defaultRules } from "./profiles";

vi.mock("./BatchView", () => ({ BatchView: () => <p>vista-lotes</p> }));
vi.mock("./DocsView", () => ({ DocsView: () => <p>vista-ayuda</p> }));
vi.mock("./ProfilesView", () => ({ ProfilesView: () => <p>vista-perfiles</p> }));
vi.mock("./HistoryView", () => ({ HistoryView: () => <p>vista-historial</p> }));
vi.mock("./watch/WatchView", () => ({ WatchView: (p: { profiles: { id: string }[] }) => <p>vista-vigilancia {p.profiles.map((x) => x.id).join(",")}</p> }));

beforeEach(() => undefined);
afterEach(cleanup);

const props = {
  batch: { phase: "idle" },
  settings: {},
  onSettings: () => undefined,
  profiles: { all: [{ id: "default", name: "Predeterminado" }] },
  panelProfiles: {},
  rules: defaultRules(),
  onApplyProfile: () => undefined,
  history: {},
  menu: null,
  onShowWelcome: () => undefined,
  onTrySample: () => undefined,
} as unknown as Omit<Parameters<typeof ViewSwitch>[0], "view">;

describe("ViewSwitch", () => {
  it("muestra la vista de cada sección", () => {
    for (const [view, text] of [["batch", "vista-lotes"], ["docs", "vista-ayuda"], ["profiles", "vista-perfiles"], ["history", "vista-historial"], ["watch", "vista-vigilancia default"]] as const) {
      render(<ViewSwitch {...props} view={view} />);
      expect(screen.getByText(text)).toBeTruthy();
      cleanup();
    }
  });
});
