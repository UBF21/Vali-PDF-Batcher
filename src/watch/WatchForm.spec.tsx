// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const pickFolder = vi.hoisted(() => vi.fn());
vi.mock("../api", () => ({ pickFolder }));

import { WatchForm } from "./WatchForm";
import { DEFAULT_WATCH_CONFIG } from "./watchStore";

afterEach(cleanup);

const profiles = [
  { id: "default", name: "Predeterminado" },
  { id: "f", name: "Facturas" },
];

function setup(locked = false, config = DEFAULT_WATCH_CONFIG) {
  const onChange = vi.fn();
  render(<WatchForm config={config} profiles={profiles} locked={locked} onChange={onChange} />);
  return onChange;
}

describe("WatchForm", () => {
  it("tiene los tres grupos y todos los campos del spec con sus valores por defecto", () => {
    setup();
    for (const g of ["Qué vigilar", "Cuándo unir", "Al terminar"]) expect(screen.getByRole("heading", { level: 2, name: g })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Incluir subcarpetas" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Perfil a aplicar" }).textContent).toBe("Predeterminado");
    expect((screen.getByRole("spinbutton", { name: "Esperar a que se estabilice (30 s)" }) as HTMLInputElement).value).toBe("30");
    expect((screen.getByRole("spinbutton", { name: "Mínimo de documentos" }) as HTMLInputElement).value).toBe("5");
    expect(screen.getByRole("combobox", { name: "Ejecutar aunque falten documentos tras" }).textContent).toBe("30 minutos");
    expect((screen.getByRole("switch", { name: "Avisarme al terminar" }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("switch", { name: "Reanudar al abrir la aplicación" }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("false");
  });

  it("elige las carpetas con el selector del sistema", async () => {
    pickFolder.mockResolvedValueOnce("C:\\Entrada").mockResolvedValueOnce(null);
    const onChange = setup();
    await userEvent.click(screen.getByRole("button", { name: "Elegir… Carpeta a vigilar" }));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith({ folder: "C:\\Entrada" }));
    await userEvent.click(screen.getByRole("button", { name: "Elegir… Guardar en" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("con la vigilancia activa no se cambia qué ni cuándo, pero sí los avisos", async () => {
    const onChange = setup(true);
    expect((screen.getByRole("switch", { name: "Incluir subcarpetas" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("spinbutton", { name: "Mínimo de documentos" }) as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("switch", { name: "Avisarme al terminar" }));
    expect(onChange).toHaveBeenCalledWith({ notify: false });
  });

  it("un temporizador guardado que no está en la lista se conserva", () => {
    setup(false, { ...DEFAULT_WATCH_CONFIG, maxWaitMins: 7 });
    expect(screen.getByRole("combobox", { name: "Ejecutar aunque falten documentos tras" }).textContent).toBe("7 minutos");
  });
});
