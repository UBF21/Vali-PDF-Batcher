// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE_ID, allProfiles, defaultRules, rulesOf, type Profile } from "./profiles";
import { ProfilesView } from "./ProfilesView";
import type { Profiles } from "./useProfiles";
import { DEFAULT_SETTINGS } from "./types";
import { TooltipProvider } from "@/components/ui/tooltip";

beforeEach(() => {
  // El área de desplazamiento mide con ResizeObserver, que jsdom no trae.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

const custom = rulesOf({ ...DEFAULT_SETTINGS, maxPages: 20, order: "size" });
const facturas: Profile = { id: "f", name: "Facturas", rules: custom, updatedAt: 1 };

function stub(over: Partial<Profiles> = {}): Profiles {
  const user = over.user ?? [];
  const all = allProfiles(user);
  return {
    user,
    all,
    active: all[0],
    ready: true,
    issue: null,
    create: vi.fn(() => null),
    rename: vi.fn(() => null),
    duplicate: vi.fn(),
    remove: vi.fn(),
    updateRules: vi.fn(),
    setActive: vi.fn(),
    ...over,
  } as Profiles;
}

function setup(profiles: Profiles, props: { current?: ReturnType<typeof defaultRules>; running?: boolean } = {}) {
  const onApply = vi.fn();
  render(
    <TooltipProvider>
      <ProfilesView profiles={profiles} current={props.current ?? defaultRules()} running={props.running ?? false} onApply={onApply} />
    </TooltipProvider>,
  );
  return { onApply, user: userEvent.setup() };
}

describe("ProfilesView", () => {
  it("lista «Predeterminado» primero y activo, luego los de fábrica, y explica que aún no hay perfiles propios", () => {
    setup(stub());
    expect(screen.getByRole("heading", { level: 1, name: "Perfiles" })).toBeTruthy();
    const items = within(screen.getByRole("list", { name: "Perfiles" })).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain("Predeterminado");
    expect(items[0].textContent).toContain("Activo");
    expect(items.slice(1).map((i) => i.textContent)).toEqual(["Lotes de 25 páginas", "Para correo (20 MB)", "Archivo verificado"]);
    expect(screen.getByText(/Aún no tienes perfiles propios/)).toBeTruthy();
  });

  it("crea un perfil desde las reglas actuales con el nombre escrito y limpia el campo", async () => {
    const profiles = stub();
    const { user } = setup(profiles, { current: custom });
    await user.type(screen.getByRole("textbox", { name: "Nombre del perfil nuevo" }), "Facturas");
    await user.click(screen.getByRole("button", { name: "Crear desde las reglas actuales" }));
    expect(profiles.create).toHaveBeenCalledWith("Facturas", custom);
    expect((screen.getByRole("textbox", { name: "Nombre del perfil nuevo" }) as HTMLInputElement).value).toBe("");
  });

  it("Enter en el campo también crea", async () => {
    const profiles = stub();
    const { user } = setup(profiles);
    await user.type(screen.getByRole("textbox", { name: "Nombre del perfil nuevo" }), "Mensual{Enter}");
    expect(profiles.create).toHaveBeenCalledWith("Mensual", defaultRules());
  });

  it("muestra el motivo si el nombre no sirve y conserva lo escrito", async () => {
    const profiles = stub({ create: vi.fn(() => "Ya existe un perfil con ese nombre.") });
    const { user } = setup(profiles);
    await user.type(screen.getByRole("textbox", { name: "Nombre del perfil nuevo" }), "Facturas");
    await user.click(screen.getByRole("button", { name: "Crear desde las reglas actuales" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Ya existe un perfil");
    expect((screen.getByRole("textbox", { name: "Nombre del perfil nuevo" }) as HTMLInputElement).value).toBe("Facturas");
  });

  it("al elegir un perfil muestra sus reglas", async () => {
    const { user } = setup(stub({ user: [facturas] }));
    await user.click(screen.getByRole("button", { name: /Facturas/ }));
    const rules = screen.getByRole("list", { name: "Reglas del perfil" });
    expect(rules.textContent).toContain("Páginas por lote");
    expect(rules.textContent).toContain("20");
    expect(rules.textContent).toContain("Tamaño");
  });

  it("«Aplicar al lote» pide aplicar el perfil elegido", async () => {
    const { user, onApply } = setup(stub({ user: [facturas] }));
    await user.click(screen.getByRole("button", { name: /Facturas/ }));
    await user.click(screen.getByRole("button", { name: "Aplicar al lote" }));
    expect(onApply).toHaveBeenCalledWith("f");
  });

  it("mientras se une no se puede aplicar y se explica por qué", () => {
    setup(stub(), { running: true });
    expect((screen.getByRole("button", { name: "Aplicar al lote" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Espera a que termine la unión/)).toBeTruthy();
  });

  it("el perfil activo se marca «modificado» si las reglas actuales ya no coinciden", () => {
    setup(stub(), { current: custom });
    expect(screen.getByRole("list", { name: "Perfiles" }).textContent).toContain("modificado");
  });

  it("duplicar llama a duplicate con el perfil elegido (también el predeterminado)", async () => {
    const profiles = stub();
    const { user } = setup(profiles);
    await user.click(screen.getByRole("button", { name: "Duplicar" }));
    expect(profiles.duplicate).toHaveBeenCalledWith(DEFAULT_PROFILE_ID);
  });

  it("el predeterminado no se puede renombrar, borrar ni sobrescribir", () => {
    setup(stub());
    for (const name of ["Renombrar", "Eliminar", "Actualizar con las reglas actuales"]) expect(screen.queryByRole("button", { name }), name).toBeNull();
  });

  it("un perfil de fábrica muestra su descripción y su resumen, se puede duplicar y aplicar pero no renombrar, borrar ni sobrescribir", async () => {
    const profiles = stub();
    const { user, onApply } = setup(profiles);
    await user.click(screen.getByRole("button", { name: /Para correo/ }));
    expect(screen.getByRole("heading", { level: 2, name: "Para correo (20 MB)" })).toBeTruthy();
    expect(screen.getByText(/Incluido con la aplicación: lotes de hasta 20 MB/)).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Reglas del perfil" })).getByText("20 MB (holgura 0 %)")).toBeTruthy();
    for (const name of ["Renombrar", "Eliminar", "Actualizar con las reglas actuales"]) expect(screen.queryByRole("button", { name }), name).toBeNull();
    await user.click(screen.getByRole("button", { name: "Duplicar" }));
    expect(profiles.duplicate).toHaveBeenCalledWith("factory-email");
    await user.click(screen.getByRole("button", { name: "Aplicar al lote" }));
    expect(onApply).toHaveBeenCalledWith("factory-email");
  });

  it("renombrar: muestra el campo con el nombre actual, valida y guarda", async () => {
    const rename = vi.fn().mockReturnValueOnce("El nombre admite hasta 60 caracteres.").mockReturnValue(null);
    const { user } = setup(stub({ user: [facturas], rename }));
    await user.click(screen.getByRole("button", { name: /Facturas/ }));
    await user.click(screen.getByRole("button", { name: "Renombrar" }));
    const field = screen.getByRole("textbox", { name: "Nuevo nombre" }) as HTMLInputElement;
    expect(field.value).toBe("Facturas");
    await user.clear(field);
    await user.type(field, "Otro");
    await user.click(screen.getByRole("button", { name: "Guardar nombre" }));
    expect((await screen.findByRole("alert")).textContent).toContain("hasta 60");
    await user.click(screen.getByRole("button", { name: "Guardar nombre" }));
    expect(rename).toHaveBeenLastCalledWith("f", "Otro");
    expect(screen.queryByRole("textbox", { name: "Nuevo nombre" })).toBeNull();
  });

  it("eliminar pide confirmación y solo borra al confirmar", async () => {
    const profiles = stub({ user: [facturas] });
    const { user } = setup(profiles);
    await user.click(screen.getByRole("button", { name: /Facturas/ }));
    await user.click(screen.getByRole("button", { name: "Eliminar" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Facturas");
    await user.click(within(dialog).getByRole("button", { name: "Conservar" }));
    expect(profiles.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Eliminar" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Eliminar perfil" }));
    expect(profiles.remove).toHaveBeenCalledWith("f");
  });

  it("«Actualizar con las reglas actuales» guarda las reglas del panel en el perfil; apagado si ya coinciden", async () => {
    const profiles = stub({ user: [facturas] });
    const { user } = setup(profiles, { current: defaultRules() });
    await user.click(screen.getByRole("button", { name: /Facturas/ }));
    await user.click(screen.getByRole("button", { name: "Actualizar con las reglas actuales" }));
    expect(profiles.updateRules).toHaveBeenCalledWith("f", defaultRules());
    cleanup();
    setup(stub({ user: [facturas] }), { current: custom });
    await userEvent.click(screen.getByRole("button", { name: /Facturas/ }));
    expect((screen.getByRole("button", { name: "Actualizar con las reglas actuales" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("avisa cuando el archivo estaba dañado, se reparó o es de una versión futura", () => {
    for (const [issue, text] of [
      ["corrupt", /dañado/],
      ["repaired", /descartaron/],
      ["future", /versión más nueva/],
    ] as const) {
      setup(stub({ issue }));
      expect(screen.getByRole("status").textContent).toMatch(text);
      cleanup();
    }
  });
});
