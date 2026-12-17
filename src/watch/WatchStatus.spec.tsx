// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../i18n";
import { WatchPending, WatchStatus, statusLine } from "./WatchStatus";
import type { WatchStateEvent } from "./types";

afterEach(cleanup);

const st = (o: Partial<WatchStateEvent>): WatchStateEvent => ({ phase: "idle", folder: "C:\E", docs: 0, stable: 0, minDocs: 5, secsLeft: null, reason: null, ...o });

describe("statusLine", () => {
  it("dice cada estado con los textos del spec", () => {
    expect(statusLine({ active: false, state: null, step: null })).toBe("Apagada.");
    expect(statusLine({ active: true, state: st({}), step: null })).toBe("Esperando archivos…");
    expect(statusLine({ active: true, state: st({ phase: "settling", docs: 3, secsLeft: 18 }), step: null })).toBe("3 documentos detectados · estabilizándose (faltan 18 s)");
    expect(statusLine({ active: true, state: st({ phase: "settling", docs: 1, secsLeft: 4 }), step: null })).toBe("1 documento detectado · estabilizándose (faltan 4 s)");
    expect(statusLine({ active: true, state: st({ phase: "waiting", stable: 2, secsLeft: 245 }), step: null })).toBe("2 documentos listos de 5 necesarios · se une igualmente en 4 min 05 s");
    expect(statusLine({ active: true, state: st({ phase: "waiting", stable: 2 }), step: null })).toBe("2 documentos listos de 5 necesarios");
    expect(statusLine({ active: true, state: st({}), step: { kind: "running", lot: 2, total: 4 } })).toBe("Unión automática en curso (lote 2 de 4)");
    expect(statusLine({ active: true, state: st({}), step: { kind: "queued" } })).toBe("En cola: hay una unión manual en curso.");
    expect(statusLine({ active: true, state: st({ phase: "ready" }), step: null })).toBe("Preparando la unión automática…");
  });

  it("en inglés", () => {
    changeLanguage("en");
    expect(statusLine({ active: true, state: st({ phase: "settling", docs: 3, secsLeft: 18 }), step: null })).toBe("3 documents detected · settling (18 s left)");
    expect(statusLine({ active: true, state: st({}), step: { kind: "queued" } })).toBe("Queued: a manual merge is in progress.");
  });
});

describe("WatchStatus", () => {
  it("anuncia el estado, muestra la barra al unir y el motivo de la pausa", () => {
    const { rerender } = render(<WatchStatus active state={st({})} step={{ kind: "running", lot: 2, total: 4 }} error={null} orderNotice={false} />);
    expect(screen.getByRole("status").textContent).toContain("lote 2 de 4");
    expect(screen.getByRole("progressbar")).toBeTruthy();
    rerender(<WatchStatus active={false} state={null} step={null} error="En pausa: La carpeta ya no existe" orderNotice={false} />);
    expect(screen.getByRole("alert").textContent).toBe("En pausa: La carpeta ya no existe");
    rerender(<WatchStatus active state={st({})} step={null} error={null} orderNotice />);
    expect(screen.getByText("El orden manual no tiene sentido sin una persona: se usará el orden natural.")).toBeTruthy();
  });
});

describe("WatchPending", () => {
  it("sin pendientes no se ve; con ellos ofrece abrirlos en un lote o descartar la lista", async () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    const { rerender, container } = render(<WatchPending pending={[]} onOpen={onOpen} onDismiss={onDismiss} />);
    expect(container.textContent).toBe("");
    rerender(<WatchPending pending={[{ path: "C:\E\c.pdf", size: 1, mtime: 1, name: "c.pdf", status: "needsPassword" }]} onOpen={onOpen} onDismiss={onDismiss} />);
    expect(screen.getByText("1 PDF necesita contraseña o está dañado. Sigue en la carpeta y no se reintenta solo.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Abrir en un lote" }));
    await userEvent.click(screen.getByRole("button", { name: "Descartar la lista" }));
    expect([onOpen.mock.calls.length, onDismiss.mock.calls.length]).toEqual([1, 1]);
  });
});
