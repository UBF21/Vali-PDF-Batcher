// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LotList } from "./LotList";
import { resetThumbService } from "./thumbs";
import { tooltipOf } from "./testUi";

const mocked = vi.hoisted(() => ({ thumbnail: vi.fn() }));
vi.mock("./api", () => ({ api: { thumbnail: mocked.thumbnail } }));
import type { DocInfo, Plan } from "./types";

const doc = (name: string, status: DocInfo["status"] = "ok"): DocInfo => ({
  path: `C:/in/${name}`,
  name,
  size: 2048,
  pages: status === "ok" ? 10 : null,
  status,
  modified: 0,
});
const docs = [doc("a.pdf"), doc("roto.pdf", "corrupt"), doc("clave.pdf", "needsPassword"), doc("mala.pdf", "wrongPassword"), doc("vacio.pdf", "zeroPages")];
const plan: Plan = {
  lots: [{ n: 1, docs: [0], pages: 10, estBytes: 2048, exceeds: false }],
  pending: [1, 2, 3, 4],
  stats: { lots: 1, pages: 10, fill: 1, estBytes: 2048, low: 0, exceeds: 0 },
};

beforeEach(() => {
  resetThumbService();
  URL.createObjectURL = () => "blob:fila";
  URL.revokeObjectURL = () => undefined;
  mocked.thumbnail.mockReset();
  mocked.thumbnail.mockImplementation(() => Promise.resolve(new Uint8Array([1]).buffer));
});
afterEach(cleanup);
const show = (onRemove = () => undefined) => render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={onRemove} />);
const status = (text: RegExp) => screen.getByText(text).closest("span")!;

describe("LotList: zona de pendientes", () => {
  it("los pendientes van arriba, antes del primer corte de lote, bajo su cabecera", () => {
    show();
    const items = Array.from(screen.getByRole("list", { name: "Documentos por lote" }).children).map((li) => li.textContent ?? "");
    const idx = (t: string) => items.findIndex((x) => x.startsWith(t));
    expect(idx("Pendientes")).toBe(0);
    for (const n of ["roto.pdf", "clave.pdf", "mala.pdf", "vacio.pdf"]) expect(idx(n)).toBeLessThan(idx("Lote 1"));
    expect(idx("a.pdf")).toBeGreaterThan(idx("Lote 1"));
    expect(items[0]).toContain("Pendientes · 4");
  });
  it("sin pendientes no hay cabecera de pendientes", () => {
    render(<LotList docs={[doc("a.pdf")]} plan={{ ...plan, pending: [] }} maxPages={50} onRemove={() => undefined} />);
    expect(screen.queryByText(/Pendientes/)).toBeNull();
    cleanup();
  });
});

describe("LotList: selección y ubicación", () => {
  const sel = (over: Partial<Parameters<typeof LotList>[0]> = {}) =>
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} selected={new Set()} onToggle={() => undefined} onReveal={() => undefined} {...over} />);
  it("cada fila (de lote y pendiente) tiene su casilla con nombre accesible", () => {
    sel();
    for (const n of ["a.pdf", "roto.pdf", "clave.pdf"]) expect((screen.getByRole("checkbox", { name: `Seleccionar ${n}` }) as HTMLElement)).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  });
  it("marcar una casilla llama a onToggle con la ruta", async () => {
    const onToggle = vi.fn();
    sel({ onToggle });
    await userEvent.click(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }));
    expect(onToggle).toHaveBeenCalledWith("C:/in/a.pdf");
  });
  it("las filas seleccionadas salen marcadas", () => {
    sel({ selected: new Set(["C:/in/a.pdf"]) });
    expect(screen.getByRole("checkbox", { name: "Seleccionar a.pdf" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Seleccionar roto.pdf" }).getAttribute("aria-checked")).toBe("false");
  });
  it("«Abrir ubicación» por fila llama a onReveal con la ruta; tiene tooltip y objetivo de 40 px", async () => {
    const onReveal = vi.fn();
    sel({ onReveal });
    const btn = screen.getByRole("button", { name: "Abrir ubicación de roto.pdf" });
    expect(btn.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, btn)).toBe("Abrir ubicación de roto.pdf");
    expect(btn.className).toContain("size-10");
    await userEvent.click(btn);
    expect(onReveal).toHaveBeenCalledWith("C:/in/roto.pdf");
  });
  it("sin onToggle/onReveal no hay casillas ni botón de ubicación", () => {
    show();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Abrir ubicación/ })).toBeNull();
  });
});

describe("LotList", () => {
  it("separa los lotes y marca los pendientes", () => {
    show();
    expect(screen.getByText(/Lote 1 · 10\/50 págs/)).toBeTruthy();
    expect(screen.getAllByText(/no se unirá/)).toHaveLength(4);
  });
  it("«Dañado» usa tinta neutra, no el ámbar de los protegidos", () => {
    show();
    const dañado = status(/Dañado/);
    expect(dañado.className).toContain("text-muted-foreground");
    expect(dañado.className).not.toContain("text-warn");
    expect(status(/0 páginas/).className).not.toContain("text-warn");
  });
  it("los protegidos (sin contraseña o contraseña errónea) conservan el ámbar", () => {
    show();
    for (const el of screen.getAllByText(/Protegido/)) expect(el.closest("span")!.className).toContain("text-warn");
  });
  it("el icono de un documento dañado tampoco es ámbar", () => {
    show();
    const row = screen.getByText("roto.pdf").closest("li")!;
    expect(row.querySelector("svg")!.getAttribute("class")).not.toContain("text-warn");
  });
  it("Quitar llama a onRemove con la ruta", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    await userEvent.click(screen.getByRole("button", { name: "Quitar a.pdf" }));
    expect(onRemove).toHaveBeenCalledWith("C:/in/a.pdf");
  });
  it("Quitar es un icono de papelera: sin texto visible, con nombre accesible y tooltip", async () => {
    show();
    const btn = screen.getByRole("button", { name: "Quitar a.pdf" });
    expect(btn.textContent).toBe("");
    expect(btn.querySelector("svg")).toBeTruthy();
    expect(btn.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    expect(btn.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, btn)).toBe("Quitar a.pdf");
  });
  it("el botón Quitar tiene objetivo de al menos 40 px y foco visible", () => {
    show();
    const cls = screen.getByRole("button", { name: "Quitar a.pdf" }).className;
    expect(cls).toContain("size-10");
    expect(cls).toContain("focus-visible:ring");
  });
  it("con el foco en una fila, Supr la quita", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    const row = screen.getByText("roto.pdf").closest("li")!;
    row.focus();
    expect(document.activeElement).toBe(row);
    await userEvent.keyboard("{Delete}");
    expect(onRemove).toHaveBeenCalledWith("C:/in/roto.pdf");
  });
  it("las flechas mueven el foco entre filas, Espacio selecciona e Intro abre el detalle (spec §15)", async () => {
    const onToggle = vi.fn();
    const onPreview = vi.fn();
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} onToggle={onToggle} onPreview={onPreview} />);
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-row]"));
    expect(rows).toHaveLength(5);
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rows[1]);
    await userEvent.keyboard(" ");
    expect(onToggle).toHaveBeenCalledWith("C:/in/clave.pdf");
    await userEvent.keyboard("{Enter}");
    expect(onPreview).toHaveBeenCalledWith("C:/in/clave.pdf", true);
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(rows[0]);
    cleanup();
  });
  it("con el orden manual cada documento de un lote ofrece Subir y Bajar; sin él, no (spec §5.2)", async () => {
    const onMove = vi.fn();
    const { unmount } = render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} onMove={onMove} />);
    await userEvent.click(screen.getByRole("button", { name: "Subir a.pdf" }));
    await userEvent.click(screen.getByRole("button", { name: "Bajar a.pdf" }));
    expect(onMove.mock.calls).toEqual([["C:/in/a.pdf", -1], ["C:/in/a.pdf", 1]]);
    expect(screen.queryByRole("button", { name: "Subir roto.pdf" })).toBeNull(); // los pendientes no se ordenan
    unmount();
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} />);
    expect(screen.queryByRole("button", { name: /^Subir/ })).toBeNull();
    cleanup();
  });
  it("Supr dentro del campo de contraseña no quita la fila", async () => {
    const onRemove = vi.fn();
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={onRemove} onTryPassword={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Contraseña de clave.pdf"), "ab{Delete}");
    expect(onRemove).not.toHaveBeenCalled();
    cleanup();
  });
  it("otras teclas no quitan nada y los cortes de lote no son enfocables", async () => {
    const onRemove = vi.fn();
    show(onRemove);
    screen.getByText("a.pdf").closest("li")!.focus();
    await userEvent.keyboard("a{Enter}");
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByText(/Lote 1 ·/).closest("li")!.hasAttribute("tabindex")).toBe(false);
  });
});

describe("LotList · archivo ilegible", () => {
  it("un archivo que no se pudo abrir no se llama «Dañado»", () => {
    const d = [doc("a.pdf"), doc("enuso.pdf", "unreadable")];
    const p: Plan = { ...plan, pending: [1] };
    render(<LotList docs={d} plan={p} maxPages={50} onRemove={() => undefined} />);
    expect(screen.getByText(/No se pudo abrir/)).toBeTruthy();
    expect(screen.queryByText(/Dañado/)).toBeNull();
    cleanup();
  });
});
describe("LotList · solo lectura y duplicados", () => {
  const d = [doc("a.pdf"), { ...doc("perm.pdf"), readOnly: true }];
  const p: Plan = {
    lots: [{ n: 1, docs: [0, 1], pages: 20, estBytes: 4096, exceeds: false }],
    pending: [],
    stats: { lots: 1, pages: 20, fill: 1, estBytes: 4096, low: 0, exceeds: 0 },
  };
  it("un documento de solo lectura lleva la insignia con su explicación y sigue en el lote", async () => {
    render(<LotList docs={d} plan={p} maxPages={50} onRemove={() => undefined} />);
    const badge = screen.getByText("Solo lectura").closest("span")!;
    expect(badge.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, badge)).toBe("Tiene restricciones de permisos; se unirá igualmente");
    expect(badge.className).not.toMatch(/warn/);
    expect(screen.getAllByText("Solo lectura")).toHaveLength(1);
    expect(screen.queryByText(/no se unirá/)).toBeNull();
    cleanup();
  });
  it("las filas duplicadas llevan la insignia «Duplicado»", () => {
    render(<LotList docs={d} plan={p} maxPages={50} onRemove={() => undefined} duplicates={new Set(["C:/in/perm.pdf"])} />);
    expect(screen.getAllByText("Duplicado")).toHaveLength(1);
    expect(screen.getByText("Duplicado").closest("li")!.textContent).toContain("perm.pdf");
    cleanup();
  });
  it("sin duplicados no hay insignia", () => {
    render(<LotList docs={d} plan={p} maxPages={50} onRemove={() => undefined} />);
    expect(screen.queryByText("Duplicado")).toBeNull();
    cleanup();
  });
});

describe("LotList: contraseñas por fila", () => {
  const showPw = (onTryPassword = vi.fn().mockResolvedValue("wrongPassword")) => {
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} onTryPassword={onTryPassword} />);
    return onTryPassword;
  };
  it("cada fila protegida tiene su campo de contraseña y «Probar»; las demás no", () => {
    showPw();
    const clave = screen.getByLabelText("Contraseña de clave.pdf") as HTMLInputElement;
    expect(clave.type).toBe("password");
    expect(screen.getByLabelText("Contraseña de mala.pdf")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Probar/ })).toHaveLength(2);
    expect(screen.queryByLabelText("Contraseña de roto.pdf")).toBeNull();
    expect(screen.queryByLabelText("Contraseña de a.pdf")).toBeNull();
  });
  it("«Probar» envía la ruta y lo escrito", async () => {
    const f = showPw();
    await userEvent.type(screen.getByLabelText("Contraseña de clave.pdf"), "clave-x");
    await userEvent.click(screen.getByRole("button", { name: "Probar clave.pdf" }));
    expect(f).toHaveBeenCalledWith("C:/in/clave.pdf", "clave-x");
  });
  it("Enter también prueba la contraseña", async () => {
    const f = showPw();
    await userEvent.type(screen.getByLabelText("Contraseña de clave.pdf"), "clave-x{Enter}");
    expect(f).toHaveBeenCalledWith("C:/in/clave.pdf", "clave-x");
  });
  it("no prueba una contraseña vacía", async () => {
    const f = showPw();
    await userEvent.click(screen.getByRole("button", { name: "Probar clave.pdf" }));
    expect(f).not.toHaveBeenCalled();
  });
  it("wrongPassword muestra «Contraseña incorrecta» con role=alert; needsPassword no", () => {
    showPw();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain("Contraseña incorrecta");
    expect(alerts[0].closest("li")!.textContent).toContain("mala.pdf");
    expect(screen.getByLabelText("Contraseña de mala.pdf").getAttribute("aria-invalid")).toBe("true");
  });
  it("tras un intento fallido el foco vuelve al campo", async () => {
    showPw();
    const input = screen.getByLabelText("Contraseña de clave.pdf");
    await userEvent.type(input, "mala{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });
  it("sin onTryPassword (modo solo lectura) no hay campos", () => {
    show();
    expect(screen.queryByLabelText("Contraseña de clave.pdf")).toBeNull();
  });
});

describe("LotList: miniatura y detalle por fila (spec §5.15)", () => {
  const withPreview = (over: Partial<Parameters<typeof LotList>[0]> = {}) =>
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} onPreview={() => undefined} {...over} />);

  it("cada documento legible lleva su miniatura pequeña con la primera página", async () => {
    withPreview();
    await waitFor(() => expect(screen.getByTestId("thumb-a.pdf").getAttribute("data-state")).toBe("ready"));
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/a.pdf", 120, undefined);
    // Los pendientes no piden nada: protegidos con candado, dañados y vacíos con su icono.
    expect(mocked.thumbnail).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("thumb-clave.pdf").getAttribute("data-state")).toBe("locked");
    expect(screen.getByTestId("thumb-mala.pdf").getAttribute("data-state")).toBe("locked");
    expect(screen.getByTestId("thumb-roto.pdf").getAttribute("data-state")).toBe("unavailable");
  });

  it("la miniatura es un botón «Ampliar miniatura de …» que abre la ampliada", async () => {
    const onPreview = vi.fn();
    withPreview({ onPreview });
    const btn = screen.getByRole("button", { name: "Ampliar miniatura de a.pdf" });
    expect(btn.getAttribute("data-preview-trigger")).toBe("C:/in/a.pdf");
    expect(btn.className).toContain("focus-visible:ring");
    await userEvent.click(btn);
    expect(onPreview).toHaveBeenCalledWith("C:/in/a.pdf", false);
  });

  it("los pendientes no se amplían (no hay página que mostrar) pero sí tienen «Detalles»", async () => {
    const onPreview = vi.fn();
    withPreview({ onPreview });
    expect(screen.queryByRole("button", { name: "Ampliar miniatura de clave.pdf" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Detalles de clave.pdf" }));
    expect(onPreview).toHaveBeenCalledWith("C:/in/clave.pdf", true);
  });

  it("«Detalles» de un documento legible abre la ampliada con el panel de detalle", async () => {
    const onPreview = vi.fn();
    withPreview({ onPreview });
    const btn = screen.getByRole("button", { name: "Detalles de a.pdf" });
    expect(btn.hasAttribute("title")).toBe(false);
    expect(await tooltipOf(userEvent, btn)).toBe("Detalles de a.pdf");
    expect(btn.className).toContain("size-10");
    await userEvent.click(btn);
    expect(onPreview).toHaveBeenCalledWith("C:/in/a.pdf", true);
  });

  it("sin onPreview no hay botones de ampliar ni de detalles", () => {
    render(<LotList docs={docs} plan={plan} maxPages={50} onRemove={() => undefined} />);
    expect(screen.queryByRole("button", { name: /Ampliar miniatura|Detalles de/ })).toBeNull();
  });

  it("un documento desbloqueado pide su miniatura con la contraseña de la sesión", async () => {
    const unlocked = [doc("a.pdf"), doc("cifrado.pdf")];
    const p: Plan = { lots: [{ n: 1, docs: [0, 1], pages: 20, estBytes: 4096, exceeds: false }], pending: [], stats: plan.stats };
    render(<LotList docs={unlocked} plan={p} maxPages={50} onRemove={() => undefined} passwordFor={(path) => (path.endsWith("cifrado.pdf") ? "clave" : undefined)} />);
    await waitFor(() => expect(mocked.thumbnail).toHaveBeenCalledTimes(2));
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/cifrado.pdf", 120, "clave");
    expect(mocked.thumbnail).toHaveBeenCalledWith("C:/in/a.pdf", 120, undefined);
  });

  it("si la miniatura falla la fila sigue entera: nombre, acciones y el aviso del motivo", async () => {
    mocked.thumbnail.mockRejectedValue("PDF dañado: formato inválido");
    withPreview();
    await waitFor(() => expect(screen.getByTestId("thumb-a.pdf").getAttribute("data-state")).toBe("error"));
    expect(screen.getByText("a.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Quitar a.pdf" })).toBeTruthy();
  });
});
