// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickFolder } from "./api";
import { DestinationBar } from "./DestinationBar";
import { DestinationHintContext, type DestinationHint } from "./destinationHint";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DEFAULT_SETTINGS, type Settings } from "./types";

vi.mock("./api", () => ({ api: { openPath: vi.fn() }, pickFolder: vi.fn() }));

const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, destination: "D:/Salida", ...over });
const show = (s: Settings, hint: DestinationHint | null = null, onSettings = vi.fn()) =>
  render(
    <TooltipProvider>
      <DestinationHintContext.Provider value={hint}>
        <DestinationBar settings={s} onSettings={onSettings} disabled={false} rulesOpen={false} onToggleRules={() => undefined} />
      </DestinationHintContext.Provider>
    </TooltipProvider>,
  );

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("DestinationBar: comparación visual", () => {
  it("la ruta elegida se marca como región dinámica (data-vr-mask); «Elegir carpeta» no", () => {
    show(settings());
    expect(screen.getByText("D:/Salida").hasAttribute("data-vr-mask")).toBe(true);
    cleanup();
    show(settings({ destination: "" }));
    expect(document.querySelector("[data-vr-mask]")).toBeNull();
  });
});

describe("DestinationBar: pista de dónde viene el destino (P2)", () => {
  it("sin pista no muestra nada", () => {
    show(settings());
    expect(screen.queryByTestId("dest-hint")).toBeNull();
  });
  it.each([
    ["last", "Sugerido: la última carpeta que usaste."],
    ["near", "Sugerido: junto a tus archivos."],
    ["common", "Sugerido: la carpeta que reúne tus archivos."],
    ["none", "Elige dónde guardar los lotes."],
  ] as const)("pista «%s»", (hint, text) => {
    show(settings(), hint);
    const p = screen.getByTestId("dest-hint");
    expect(p.textContent).toBe(text);
    expect(p.getAttribute("data-hint")).toBe(hint);
  });
  it("elegir la carpeta a mano la deja también como la última usada", async () => {
    vi.mocked(pickFolder).mockResolvedValue("E:/Nueva");
    const onSettings = vi.fn();
    show(settings(), "last", onSettings);
    await userEvent.click(screen.getByRole("button", { name: /Guardar en/ }));
    await waitFor(() => expect(onSettings).toHaveBeenCalledWith(expect.objectContaining({ destination: "E:/Nueva", lastDestination: "E:/Nueva" })));
  });
  it("cancelar el selector no cambia nada", async () => {
    vi.mocked(pickFolder).mockResolvedValue(null);
    const onSettings = vi.fn();
    show(settings(), null, onSettings);
    await userEvent.click(screen.getByRole("button", { name: /Guardar en/ }));
    await waitFor(() => expect(pickFolder).toHaveBeenCalled());
    expect(onSettings).not.toHaveBeenCalled();
  });
});
