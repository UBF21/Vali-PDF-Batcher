// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "./i18n";
import { getDocs, searchTopics, topicById, TOPIC_SHAPES, type DocTopic } from "./docsContent";

const texts = (t: DocTopic): string[] => [
  t.title,
  t.lead,
  t.tip ?? "",
  ...(t.steps ?? []).flatMap((i) => [i.title, i.text]),
  ...(t.points ?? []).flatMap((i) => [i.title, i.text]),
  ...(t.example ? [t.example.from, t.example.to, t.example.note] : []),
  ...(t.shortcuts ?? []).flat(),
];

const inLocale = (l: "es" | "en"): DocTopic[] => {
  changeLanguage(l);
  return structuredClone(getDocs().map(({ icon: _icon, ...rest }) => rest)) as unknown as DocTopic[];
};

/** Textos que son iguales en los dos idiomas a propósito: atajos, variables de plantilla, nombres de archivo y de producto. */
const SAME = /^(|Natural|Manual|Ctrl \+ [0-9A-Z]|Menu · |Ctrl \+ Shift|\{[a-zñ:0-9}_{]+\}?|sha256|\{n:3\}_\{carpeta\}_\{fecha\})/;

describe("ayuda en inglés", () => {
  afterEach(() => changeLanguage("es"));

  it("tiene los mismos temas, pasos, puntos, atajos y ejemplos que en español", () => {
    const es = inLocale("es");
    const en = inLocale("en");
    expect(en.map((t) => t.id)).toEqual(es.map((t) => t.id));
    expect(en.map((t) => [t.id, t.steps?.length, t.points?.length, t.shortcuts?.length, Boolean(t.example), Boolean(t.tip)])).toEqual(
      es.map((t) => [t.id, t.steps?.length, t.points?.length, t.shortcuts?.length, Boolean(t.example), Boolean(t.tip)]),
    );
    expect(en).toHaveLength(TOPIC_SHAPES.length);
  });

  it("ningún texto en inglés repite el español (salvo atajos, variables y nombres propios)", () => {
    const es = inLocale("es").flatMap(texts);
    const en = inLocale("en").flatMap(texts);
    expect(en).toHaveLength(es.length);
    const same = en.filter((s, i) => s === es[i] && !SAME.test(s));
    expect(same).toEqual([]);
  });

  it("no queda español residual (acentos, «», ¿ ¡ ni palabras de interfaz en español)", () => {
    const all = inLocale("en").flatMap(texts).join("\n");
    expect(all).not.toMatch(/[áéíóúñ¿¡«»]/i);
    expect(all).not.toMatch(/\b(Lotes|Ayuda|Ajustes|Perfiles|Historial|Reglas|Unir|Quitar|Pendientes|Guardar en)\b/);
  });

  it("las variables de nombre y las columnas del CSV siguen estables en inglés", () => {
    const text = (topicById("nombre") ? texts(topicById("nombre")!) : []).join(" ");
    changeLanguage("en");
    const nombre = texts(topicById("nombre")!).join(" ");
    for (const v of ["{n", "{total}", "{paginas}", "{peso}", "{fecha}", "{hora}", "{primero}", "{ultimo}", "{carpeta}"]) expect(nombre, v).toContain(v);
    const reporte = texts(topicById("reporte")!).join(" ");
    expect(reporte).toContain("lote, archivo_salida, orden_en_lote");
    expect(reporte).toContain("Reporte_{fecha}_{hora}.csv");
    expect(text).toBeDefined();
  });

  it("el tema de ejemplos está en inglés y su búsqueda indexa las reglas en inglés", () => {
    changeLanguage("en");
    const t = topicById("ejemplos")!;
    expect(t.custom).toBe(true);
    expect(t.title).toBe("Batch examples");
    expect(t.lead).toContain("See how the app splits your PDFs into batches");
    expect(searchTopics("batch examples").map((x) => x.id)).toContain("ejemplos");
    expect(searchTopics("the last batch is the remainder").map((x) => x.id)).toContain("ejemplos");
  });

  it("la búsqueda funciona en inglés", () => {
    changeLanguage("en");
    expect(searchTopics("duplicate").map((t) => t.id)).toContain("duplicados");
    expect(searchTopics("zzzz-nothing")).toEqual([]);
  });
});
