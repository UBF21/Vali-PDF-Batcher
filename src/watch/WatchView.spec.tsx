// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => ({ api: { openPath: vi.fn() }, pickFolder: vi.fn() }));

import { changeLanguage } from "../i18n";
import type { Watch } from "./useWatch";
import { WatchView } from "./WatchView";
import { DEFAULT_WATCH_CONFIG } from "./watchStore";

afterEach(cleanup);

function fake(o: Partial<Watch> = {}): Watch {
  return {
    ready: true,
    issue: null,
    data: { config: { ...DEFAULT_WATCH_CONFIG, folder: "C:\\Entrada", dest: "C:\\Salida" }, processed: [], pending: [], log: [] },
    active: false,
    state: null,
    step: null,
    error: null,
    orderNotice: false,
    autoRunning: false,
    start: vi.fn(async () => true),
    stop: vi.fn(async () => undefined),
    setConfig: vi.fn(),
    takePending: vi.fn(() => ["C:\\Entrada\\c.pdf"]),
    ...o,
  } as Watch;
}

const profiles = [{ id: "default", name: "Predeterminado" }];

describe("WatchView", () => {
  it("título, aviso de entrada no revisada, estado apagado y «Vigilar ahora»", async () => {
    const watch = fake();
    render(<WatchView watch={watch} profiles={profiles} onOpenPending={vi.fn()} onShowHistory={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Carpeta vigilada" })).toBeTruthy();
    expect(screen.getByText("Une automáticamente los PDFs que lleguen a una carpeta. La aplicación debe estar abierta.")).toBeTruthy();
    expect(screen.getByText("Cualquier PDF que llegue a esta carpeta se unirá sin que lo revises.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Apagada.");
    await userEvent.click(screen.getByRole("button", { name: "Vigilar ahora" }));
    expect(watch.start).toHaveBeenCalledTimes(1);
  });

  it("activa: «Detener», configuración bloqueada y estado en vivo", async () => {
    const watch = fake({ active: true, state: { phase: "settling", folder: "C:\\Entrada", docs: 3, stable: 0, minDocs: 5, secsLeft: 18, reason: null } });
    render(<WatchView watch={watch} profiles={profiles} onOpenPending={vi.fn()} onShowHistory={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("3 documentos detectados · estabilizándose (faltan 18 s)");
    expect((screen.getByRole("button", { name: "Elegir… Carpeta a vigilar" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Detener" }));
    expect(watch.stop).toHaveBeenCalledTimes(1);
  });

  it("muestra el rechazo del perfil con cifrado de salida", () => {
    render(<WatchView watch={fake({ error: "No se puede vigilar con el cifrado de salida activo: nadie podría escribir la contraseña." })} profiles={profiles} onOpenPending={vi.fn()} onShowHistory={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("cifrado de salida");
  });

  it("los pendientes se abren en un lote", async () => {
    const onOpenPending = vi.fn();
    const pending = [{ path: "C:\\Entrada\\c.pdf", size: 1, mtime: 1, name: "c.pdf", status: "needsPassword" as const }];
    render(<WatchView watch={fake({ data: { config: DEFAULT_WATCH_CONFIG, processed: [], pending, log: [] } })} profiles={profiles} onOpenPending={onOpenPending} onShowHistory={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Abrir en un lote" }));
    expect(onOpenPending).toHaveBeenCalledWith(["C:\\Entrada\\c.pdf"]);
  });

  it("en inglés", () => {
    changeLanguage("en");
    render(<WatchView watch={fake()} profiles={profiles} onOpenPending={vi.fn()} onShowHistory={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Watched folder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Watch now" })).toBeTruthy();
    expect(screen.getByText("Any PDF that arrives in this folder will be merged without you reviewing it.")).toBeTruthy();
  });
});
