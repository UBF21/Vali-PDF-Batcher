// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCS, searchTopics, topicById, type DocTopic } from "./docsContent";

/** Variables que `naming::render` entiende; la prueba comprueba que siguen existiendo en el motor. */
const VARIABLES = ["n", "total", "paginas", "peso", "fecha", "hora", "primero", "ultimo", "carpeta"];

const allText = (t: DocTopic): string[] => [
  t.title,
  t.lead,
  t.tip ?? "",
  ...(t.steps ?? []).flatMap((i) => [i.title, i.text]),
  ...(t.points ?? []).flatMap((i) => [i.title, i.text]),
  ...(t.example ? [t.example.from, t.example.to, t.example.note] : []),
  ...(t.shortcuts ?? []).flat(),
];

describe("DOCS", () => {
  it("tiene los temas pedidos en este orden", () => {
    expect(DOCS.map((t) => t.id)).toEqual(["empezar", "agregar", "limites", "orden", "nombre", "contrasenas", "duplicados", "cancelar", "problemas"]);
  });

  it("cada tema tiene id único, título, resumen y pasos o puntos no vacíos", () => {
    const ids = DOCS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of DOCS) {
      expect(t.title.trim().length, t.id).toBeGreaterThan(0);
      expect(t.lead.trim().length, t.id).toBeGreaterThan(0);
      expect((t.steps?.length ?? 0) + (t.points?.length ?? 0), t.id).toBeGreaterThan(0);
      for (const i of [...(t.steps ?? []), ...(t.points ?? [])]) {
        expect(i.title.trim().length, t.id).toBeGreaterThan(0);
        expect(i.text.trim().length, t.id).toBeGreaterThan(0);
      }
    }
  });

  it("toda variable de nombre citada existe en naming.rs", () => {
    const rust = readFileSync(new URL("../src-tauri/src/naming.rs", import.meta.url), "utf8");
    for (const v of VARIABLES) expect(rust, v).toContain(`"${v}" =>`);
    const cited = new Set<string>();
    for (const t of DOCS) for (const s of allText(t)) for (const m of s.matchAll(/\{([a-zñ]+)(?::\d+)?\}/g)) cited.add(m[1]);
    expect(cited.size).toBeGreaterThan(0);
    for (const v of cited) expect(VARIABLES, `{${v}} no existe`).toContain(v);
  });

  it("el tema de nombres documenta todas las variables", () => {
    const text = allText(topicById("nombre")!).join(" ");
    for (const v of VARIABLES) expect(text, v).toContain(`{${v}`);
  });

  it("no describe funciones que aún no existen", () => {
    const text = DOCS.flatMap(allText).join(" ").toLowerCase();
    for (const banned of ["miniatura", "historial", "perfil"]) expect(text, banned).not.toContain(banned);
  });

  it("topicById encuentra un tema o devuelve undefined", () => {
    expect(topicById("limites")?.title).toBe("Límites y lotes");
    expect(topicById("no-existe")).toBeUndefined();
  });
});

describe("searchTopics", () => {
  it("sin texto devuelve todos", () => {
    expect(searchTopics("  ")).toHaveLength(DOCS.length);
  });
  it("ignora mayúsculas y acentos", () => {
    expect(searchTopics("CONTRASEÑA").map((t) => t.id)).toContain("contrasenas");
    expect(searchTopics("contrasena").map((t) => t.id)).toContain("contrasenas");
  });
  it("sin coincidencias devuelve lista vacía", () => {
    expect(searchTopics("zzzzqq")).toEqual([]);
  });
});

describe("tema de contraseñas", () => {
  const text = () => {
    const t = topicById("contrasenas")!;
    return [t.lead, ...(t.points ?? []).flatMap((p) => [p.title, p.text])].join(" ");
  };
  it("describe la función real y no dice que no se piden contraseñas", () => {
    expect(text()).not.toMatch(/no pide contraseñas/i);
    for (const s of ["Probar", "Aplicar a todos", "Contraseña incorrecta", "memoria", "sin contraseña"]) expect(text()).toContain(s);
  });
});

describe("tema de pendientes y acciones de lista", () => {
  const all = () => DOCS.flatMap(allText).join(" ");
  it("documenta el resultado con avisos, Reintentar pendientes, la selección y Abrir ubicación", () => {
    const text = all();
    for (const s of ["Unión terminada con avisos", "Reintentar pendientes", "Quitar seleccionados", "Quitar todo", "Abrir ubicación", "Pendientes"]) expect(text, s).toContain(s);
  });
  it("ya no dice que «Quitar todo» solo aparece si falla el análisis", () => {
    expect(all()).not.toMatch(/«Quitar todo» aparece si falla el análisis/);
  });
});
