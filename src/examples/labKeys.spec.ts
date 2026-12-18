// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { labKeyAction, type LabKeyEvent } from "./labKeys";

const ev = (key: string, target: EventTarget | null = document.body, extra: Partial<LabKeyEvent> = {}): LabKeyEvent => ({
  key, target, defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...extra,
});
const el = (html: string): Element => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.firstElementChild!;
};

describe("labKeyAction", () => {
  it("asigna Espacio, flechas, Inicio y Fin", () => {
    expect([" ", "ArrowLeft", "ArrowRight", "Home", "End"].map((k) => labKeyAction(ev(k)))).toEqual(["toggle", "prev", "next", "start", "end"]);
  });
  it("ignora otras teclas y las que llevan modificador o ya fueron gestionadas", () => {
    expect(labKeyAction(ev("a"))).toBeNull();
    expect(labKeyAction(ev("ArrowLeft", document.body, { ctrlKey: true }))).toBeNull();
    expect(labKeyAction(ev("Home", document.body, { altKey: true }))).toBeNull();
    expect(labKeyAction(ev("End", document.body, { metaKey: true }))).toBeNull();
    expect(labKeyAction(ev(" ", document.body, { shiftKey: true }))).toBeNull();
    expect(labKeyAction(ev("ArrowRight", document.body, { defaultPrevented: true }))).toBeNull();
  });
  it("Espacio no actúa con el foco en un botón, un interruptor, una pestaña o un campo", () => {
    for (const html of ["<button>x</button>", '<button role="switch"></button>', '<button role="tab"></button>', "<input />", '<a href="#">x</a>']) {
      expect(labKeyAction(ev(" ", el(html))), html).toBeNull();
    }
  });
  it("las flechas sí actúan sobre un botón pero no dentro de una pestaña ni de un campo", () => {
    expect(labKeyAction(ev("ArrowRight", el("<button>x</button>")))).toBe("next");
    expect(labKeyAction(ev("ArrowRight", el('<button role="tab"></button>')))).toBeNull();
    expect(labKeyAction(ev("Home", el("<input />")))).toBeNull();
  });
  it("un destino que no es un elemento no bloquea", () => {
    expect(labKeyAction(ev(" ", null))).toBe("toggle");
  });
});
