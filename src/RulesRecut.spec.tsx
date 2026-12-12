// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { DEFAULT_SETTINGS, type Settings } from "./types";

afterEach(cleanup);

function Harness({ initial, spy }: { initial: Settings; spy?: (s: Settings) => void }) {
  const [s, setS] = useState(initial);
  return (
    <RulesPanel
      s={s}
      disabled={false}
      onChange={(n) => {
        setS(n);
        spy?.(n);
      }}
    />
  );
}
const openMore = () => userEvent.click(screen.getByRole("button", { name: "Más opciones" }));
const recutSwitch = () => screen.getByRole("switch", { name: "Re-cortar por peso real" });

describe("regla «Re-cortar por peso real»", () => {
  it("vive en «Más opciones»: activa por defecto y deshabilitada mientras no hay límite de peso", async () => {
    render(<Harness initial={DEFAULT_SETTINGS} />);
    await openMore();
    expect(recutSwitch().getAttribute("aria-checked")).toBe("true");
    expect((recutSwitch() as HTMLButtonElement).disabled).toBe(true);
  });

  it("con límite de peso se puede apagar y el cambio sale en las reglas", async () => {
    const spy = vi.fn();
    render(<Harness initial={{ ...DEFAULT_SETTINGS, maxBytes: 10 * 1048576 }} spy={spy} />);
    await openMore();
    expect((recutSwitch() as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(recutSwitch());
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ recutByWeight: false }));
    expect(recutSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("si está apagada, «Más opciones» arranca abierto para que se vea", () => {
    render(<Harness initial={{ ...DEFAULT_SETTINGS, maxBytes: 10 * 1048576, recutByWeight: false }} />);
    expect(recutSwitch().getAttribute("aria-checked")).toBe("false");
  });
});
