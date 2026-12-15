import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Elige una opción de un Select de shadcn (Radix): abre el combobox por su nombre y pulsa la opción. */
export async function pickOption(user: UserEvent, combobox: string | RegExp, option: string | RegExp) {
  await user.click(screen.getByRole("combobox", { name: combobox }));
  await user.click(await within(await screen.findByRole("listbox")).findByRole("option", { name: option }));
}

/** ¿Está activado un interruptor, casilla o chip de Radix? */
export const isOn = (el: HTMLElement) => el.getAttribute("aria-checked") === "true" || el.getAttribute("data-state") === "on" || el.getAttribute("data-state") === "checked";

/** Texto del tooltip (shadcn) de un elemento: lo abre pasando el ratón y lo cierra al salir. Sustituye a leer el atributo `title`. */
export async function tooltipOf(user: Pick<UserEvent, "hover" | "unhover">, el: Element): Promise<string> {
  await user.hover(el);
  const text = (await screen.findByRole("tooltip")).textContent ?? "";
  await user.unhover(el);
  return text;
}
