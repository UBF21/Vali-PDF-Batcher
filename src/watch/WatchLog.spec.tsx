// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const openPath = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api", () => ({ api: { openPath } }));

import { WatchLog } from "./WatchLog";
import type { WatchLogEntry } from "./types";

afterEach(cleanup);

const row = (o: Partial<WatchLogEntry>): WatchLogEntry => ({ at: Date.UTC(2026, 11, 17, 10, 30), pdfs: 3, lots: 1, result: "ok", runId: "r1", dest: "C:\\Salida", ...o });

describe("WatchLog", () => {
  it("sin ejecuciones lo dice", () => {
    render(<WatchLog log={[]} onShowHistory={vi.fn()} />);
    expect(screen.getByText("Aún no hubo uniones automáticas.")).toBeTruthy();
  });

  it("la más reciente arriba, con PDFs, lotes y resultado; abre la carpeta y va al Historial", async () => {
    const onShowHistory = vi.fn();
    render(<WatchLog log={[row({ runId: "viejo", result: "failed", historyId: undefined }), row({ runId: "nuevo", pdfs: 5, lots: 2, at: Date.UTC(2026, 11, 17, 11), historyId: "h1" })]} onShowHistory={onShowHistory} />);
    const items = screen.getAllByRole("listitem");
    expect(items[0].textContent).toContain("5 PDFs · 2 lotes · correcta");
    expect(items[1].textContent).toContain("3 PDFs · 1 lotes · falló");
    expect(screen.getAllByRole("button", { name: "Ver en Historial" })).toHaveLength(1);
    await userEvent.click(screen.getAllByRole("button", { name: "Abrir carpeta" })[0]);
    expect(openPath).toHaveBeenCalledWith("C:\\Salida");
    await userEvent.click(screen.getByRole("button", { name: "Ver en Historial" }));
    expect(onShowHistory).toHaveBeenCalledTimes(1);
  });
});
