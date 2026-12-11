// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { rulesOf } from "./profiles";
import { DEFAULT_SETTINGS, type Settings } from "./types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function narrow(matches: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
function Harness({ initial, base }: { initial: Settings; base?: Settings }) {
  const [s, setS] = useState(initial);
  const profiles = base
    ? {
        options: [{ id: "default", name: "Predeterminado" }],
        activeId: "default",
        modified: true,
        baseRules: rulesOf(base),
        onApply: () => undefined,
      }
    : undefined;
  return (
    <RulesPanel s={s} onChange={setS} disabled={false} profiles={profiles} />
  );
}
const body = () => document.getElementById("reglas-cuerpo") as HTMLElement;

describe("RulesPanel · cabecera fija y cuerpo con scroll interno", () => {
  it("«Reglas» es un título fijo (sin botón de plegado) y el cuerpo desplazable no muestra barra", () => {
    narrow(true);
    render(<Harness initial={DEFAULT_SETTINGS} />);
    expect(screen.queryByRole("button", { name: /^Reglas/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Reglas" })).toBeTruthy();
    expect(body().className).toContain("overflow-y-auto");
    expect(body().style.scrollbarWidth).toBe("none");
    expect(body().style.overflowAnchor).toBe("none");
    expect(body().contains(screen.getByRole("heading", { name: "Reglas" }))).toBe(false);
  });
});

describe("RulesPanel · punto de «modificado» por sección", () => {
  it("marca solo la sección cuyas reglas difieren del perfil, con texto para lectores", () => {
    narrow(true);
    render(
      <Harness
        initial={{ ...DEFAULT_SETTINGS, summary: true }}
        base={DEFAULT_SETTINGS}
      />,
    );
    expect(
      within(screen.getByRole("button", { name: /^Extras/ })).getByText(
        "(modificado)",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("button", { name: /^Límites/ })).queryByText(
        "(modificado)",
      ),
    ).toBeNull();
  });
});

