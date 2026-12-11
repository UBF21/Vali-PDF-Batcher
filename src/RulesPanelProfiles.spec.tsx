// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { pickOption } from "./testUi";
import { DEFAULT_SETTINGS as BASE_SETTINGS, RULE_SECTIONS } from "./types";

/** Todas las secciones abiertas: estas pruebas ejercitan cada regla. */
const DEFAULT_SETTINGS = { ...BASE_SETTINGS, rulesOpen: [...RULE_SECTIONS] };

afterEach(cleanup);

describe("RulesPanel · elegir un perfil", () => {
  it("elegir otro perfil pide aplicarlo; el selector se desactiva mientras se une", async () => {
    const onApply = vi.fn();
    const profiles = { options: [{ id: "default", name: "Predeterminado" }, { id: "f", name: "Facturas" }], activeId: "default", modified: false, onApply };
    const { rerender } = render(<RulesPanel s={DEFAULT_SETTINGS} onChange={() => undefined} disabled={false} profiles={profiles} />);
    await pickOption(userEvent.setup(), "Perfil", "Facturas");
    expect(onApply).toHaveBeenCalledWith("f");
    rerender(<RulesPanel s={DEFAULT_SETTINGS} onChange={() => undefined} disabled profiles={profiles} />);
    expect((screen.getByRole("combobox", { name: "Perfil" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RulesPanel · reglas que cambian desde fuera (al aplicar un perfil)", () => {
  const panel = (s: typeof DEFAULT_SETTINGS) => <RulesPanel s={s} onChange={() => undefined} disabled={false} />;

  it("los campos de límites y holgura siguen a los ajustes nuevos", async () => {
    const { rerender } = render(panel(DEFAULT_SETTINGS));
    rerender(panel({ ...DEFAULT_SETTINGS, maxPages: 20, maxBytes: 8 * 1048576, slackPercent: 12 }));
    expect((screen.getByLabelText("Máx. páginas por lote") as HTMLInputElement).value).toBe("20");
    expect((screen.getByLabelText("Máx. peso por lote (MB)") as HTMLInputElement).value).toBe("8");
    await userEvent.click(screen.getByRole("button", { name: "Más opciones" }));
    expect((screen.getByLabelText(/Holgura del límite/) as HTMLInputElement).value).toBe("12");
  });

  it("un campo de límite vacío a medio escribir no se pisa si los ajustes no cambian", async () => {
    const { rerender } = render(panel({ ...DEFAULT_SETTINGS, maxBytes: 8 * 1048576 }));
    await userEvent.clear(screen.getByLabelText("Máx. páginas por lote"));
    rerender(panel({ ...DEFAULT_SETTINGS, maxBytes: 8 * 1048576 }));
    expect((screen.getByLabelText("Máx. páginas por lote") as HTMLInputElement).value).toBe("");
  });
});
