// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RulesPanel } from "./RulesPanel";
import { isOn, pickOption } from "./testUi";
import { DEFAULT_SETTINGS, RULE_SECTIONS, type Settings } from "./types";

afterEach(cleanup);

/** El panel con estado real: lo que cambia `onChange` vuelve a pintarse, como en la aplicación. */
function Harness({ initial, spy, disabled = false }: { initial: Settings; spy?: (s: Settings) => void; disabled?: boolean }) {
  const [s, setS] = useState(initial);
  return (
    <RulesPanel
      s={s}
      disabled={disabled}
      onChange={(n) => {
        setS(n);
        spy?.(n);
      }}
    />
  );
}
const header = (name: RegExp) => screen.getByRole("button", { name });
const more = () => userEvent.click(screen.getByRole("button", { name: "Más opciones" }));
const present = (label: string | RegExp) => screen.queryAllByLabelText(label).length > 0;

describe("RulesPanel · secciones plegables (Collapsible de shadcn)", () => {
  it("por defecto solo «Límites» está abierta; las otras tres, plegadas con aria-expanded=false", () => {
    render(<Harness initial={DEFAULT_SETTINGS} />);
    expect(header(/^Límites/).getAttribute("aria-expanded")).toBe("true");
    for (const n of [/^Orden y duplicados/, /^Salida/, /^Extras/]) expect(header(n).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByLabelText("Máx. páginas por lote")).toBeTruthy();
    expect(present("Nombre del lote")).toBe(false);
    expect(screen.queryByRole("switch", { name: /Añadir marcadores/ })).toBeNull();
  });

  it("cada cabecera apunta con aria-controls a su región nombrada", () => {
    render(<Harness initial={DEFAULT_SETTINGS} />);
    const region = document.getElementById(header(/^Límites/).getAttribute("aria-controls") ?? "");
    expect(region?.getAttribute("role")).toBe("region");
    expect(within(screen.getByRole("region", { name: "Límites" })).getByLabelText("Máx. peso por lote (MB)")).toBeTruthy();
  });

  it("Intro y Espacio abren y cierran con el teclado; abrir una cierra la anterior y se avisa en los ajustes", async () => {
    const spy = vi.fn();
    render(<Harness initial={DEFAULT_SETTINGS} spy={spy} />);
    header(/^Salida/).focus();
    await userEvent.keyboard("{Enter}");
    expect(header(/^Salida/).getAttribute("aria-expanded")).toBe("true");
    expect(header(/^Límites/).getAttribute("aria-expanded")).toBe("false");
    expect(await screen.findByLabelText("Nombre del lote")).toBeTruthy();
    expect(spy).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, rulesOpen: ["output"] });
    await userEvent.keyboard(" ");
    expect(header(/^Salida/).getAttribute("aria-expanded")).toBe("false");
    expect(spy).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, rulesOpen: [] });
  });

  it("plegada muestra el resumen en una línea; abierta, lo oculta", async () => {
    render(<Harness initial={DEFAULT_SETTINGS} />);
    expect(within(header(/^Orden y duplicados/)).getByText("Natural · sin verificar duplicados")).toBeTruthy();
    expect(within(header(/^Extras/)).getByText("marcadores")).toBeTruthy();
    expect(within(header(/^Límites/)).queryByText(/págs/)).toBeNull();
    await userEvent.click(header(/^Límites/));
    expect(within(header(/^Límites/)).getByText("50 págs · sin límite de peso")).toBeTruthy();
  });

  it("el resumen sigue a los cambios de las reglas", async () => {
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: ["extras"] }} />);
    await userEvent.click(screen.getByRole("switch", { name: /Guardar también un resumen/ }));
    await userEvent.click(header(/^Extras/));
    expect(within(header(/^Extras/)).getByText("marcadores, resumen")).toBeTruthy();
  });

  it("ajustes guardados con varias secciones abiertas se respetan, y se puede plegar «Límites»", async () => {
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: [...RULE_SECTIONS] }} />);
    expect(screen.getAllByRole("button", { expanded: true }).length).toBeGreaterThanOrEqual(4);
    await userEvent.click(header(/^Límites/));
    expect(await screen.findByRole("button", { name: /^Límites/, expanded: false })).toBeTruthy();
  });

  it("no se pierde ninguna regla: todas son alcanzables abriendo su sección", async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: [] }} />);
    expect(screen.getByRole("heading", { name: "Reglas" })).toBeTruthy();
    await user.click(header(/^Límites/));
    await more();
    for (const label of ["Máx. páginas por lote", "Máx. peso por lote (MB)", /Holgura del límite de peso/]) expect(await screen.findByLabelText(label)).toBeTruthy();
    expect(screen.getByRole("switch", { name: /«Excede»/ })).toBeTruthy();
    await user.click(header(/^Orden y duplicados/));
    expect(await screen.findByRole("combobox", { name: "Orden" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: /Verificar duplicados/ })).toBeTruthy();
    await user.click(header(/^Salida/));
    for (const name of ["Salida", "Si el archivo ya existe", "Qué hacer con los originales"]) expect(await screen.findByRole("combobox", { name })).toBeTruthy();
    expect(screen.getByLabelText("Nombre del lote")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Elegir carpeta/ })).toBeNull(); // el destino vive en la barra de destino
    await user.click(header(/^Extras/));
    for (const name of [/Añadir marcadores/, /Añadir hoja índice/, /Añadir nombre del lote y fecha/, /Guardar también un resumen/]) expect(await screen.findByRole("switch", { name })).toBeTruthy();
  });

  it("durante la unión los campos se deshabilitan pero las secciones se pueden abrir para consultar", async () => {
    render(<Harness initial={DEFAULT_SETTINGS} disabled />);
    expect((screen.getByLabelText("Máx. páginas por lote") as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(header(/^Salida/));
    expect(((await screen.findByLabelText("Nombre del lote")) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("combobox", { name: "Si el archivo ya existe" }) as HTMLButtonElement).disabled).toBe(true);
    expect((header(/^Salida/) as HTMLButtonElement).disabled).toBe(false);
  });

  it("cambiar una regla de una sección envía solo ese cambio", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: ["output"] }} spy={spy} />);
    await pickOption(user, "Si el archivo ya existe", "Omitir");
    expect(spy).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, rulesOpen: ["output"], conflict: "skip" });
  });

  it("los interruptores reflejan y cambian su regla", async () => {
    const spy = vi.fn();
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: ["extras"] }} spy={spy} />);
    const sw = screen.getByRole("switch", { name: /Añadir marcadores/ });
    expect(isOn(sw)).toBe(true);
    await userEvent.click(sw);
    expect(spy).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, rulesOpen: ["extras"], bookmarks: false });
  });
});

describe("RulesPanel · ayuda breve con «?» (Tooltip)", () => {
  it("la explicación de «excede» aparece al enfocar el «?» con el teclado", async () => {
    render(<Harness initial={{ ...DEFAULT_SETTINGS, slackPercent: 9 }} />);
    const help = await screen.findByRole("button", { name: /Ayuda: excede/ });
    expect(screen.queryByRole("tooltip")).toBeNull();
    help.focus();
    expect((await screen.findByRole("tooltip")).textContent).toMatch(/Si lo desmarcas/);
  });
  it("holgura y duplicados tienen su «?» y usarlo no cambia las reglas", async () => {
    const spy = vi.fn();
    render(<Harness initial={{ ...DEFAULT_SETTINGS, rulesOpen: ["limits"], slackPercent: 9 }} spy={spy} />);
    await userEvent.hover(await screen.findByRole("button", { name: /Ayuda: holgura/ }));
    expect((await screen.findByRole("tooltip")).textContent).toMatch(/Se reserva este margen/);
    expect(spy).not.toHaveBeenCalled();
  });
});
