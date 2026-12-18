// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FlaskConical } from "lucide-react";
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
    expect(DOCS.map((t) => t.id)).toEqual(["empezar", "agregar", "vistas", "menu", "limites", "ejemplos", "orden", "nombre", "originales", "reporte", "perfiles", "historial", "contrasenas", "duplicados", "blanco", "tamano", "cifrado", "conservar", "cancelar", "bandeja", "otraApp", "vigilancia", "problemas"]);
  });

  it("cada tema tiene id único, título, resumen y pasos o puntos no vacíos", () => {
    const ids = DOCS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of DOCS) {
      expect(t.title.trim().length, t.id).toBeGreaterThan(0);
      expect(t.lead.trim().length, t.id).toBeGreaterThan(0);
      // El tema `custom` (laboratorio de ejemplos) pinta su propio componente en lugar de pasos o puntos.
      if (t.custom) continue;
      expect((t.steps?.length ?? 0) + (t.points?.length ?? 0), t.id).toBeGreaterThan(0);
      for (const i of [...(t.steps ?? []), ...(t.points ?? [])]) {
        expect(i.title.trim().length, t.id).toBeGreaterThan(0);
        expect(i.text.trim().length, t.id).toBeGreaterThan(0);
      }
    }
  });

  it("tiene 23 temas y «Ejemplos de lotes» es el único `custom`, entre «Límites y lotes» y «Orden de los documentos»", () => {
    expect(DOCS).toHaveLength(23);
    expect(DOCS.filter((t) => t.custom).map((t) => t.id)).toEqual(["ejemplos"]);
    const ids = DOCS.map((t) => t.id);
    expect(ids.indexOf("ejemplos")).toBe(ids.indexOf("limites") + 1);
    expect(ids.indexOf("orden")).toBe(ids.indexOf("ejemplos") + 1);
    const t = topicById("ejemplos")!;
    expect(t.title).toBe("Ejemplos de lotes");
    expect(t.lead).toBe("Mira cómo la app reparte tus PDFs en lotes, con el mismo cálculo que usa al unir. Toca un documento, cambia el tope y observa qué pasa.");
    expect(t.icon).toBe(FlaskConical);
    expect(t.steps).toBeUndefined();
    expect(t.points).toBeUndefined();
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

  it("documenta los perfiles y el historial, que ya existen", () => {
    const text = DOCS.flatMap(allText).join(" ").toLowerCase();
    for (const required of ["historial", "perfil"]) expect(text, required).toContain(required);
    expect(topicById("perfiles")?.title).toBe("Perfiles de reglas");
    expect(topicById("historial")?.title).toBe("Historial");
  });

  it("la ayuda de vistas explica la lista, las miniaturas, la ampliada, el detalle y los cifrados", () => {
    const text = allText(topicById("vistas")!).join(" ");
    for (const must of [
      "Lista",
      "Miniaturas",
      "recuerda",
      "Ampliar miniatura",
      "Detalles",
      "Esc",
      "tamaño de página",
      "versión de PDF",
      "candado",
      "contraseña",
      "no se guarda",
      "500 MB",
      "Solo se dibujan las miniaturas",
    ]) {
      expect(text, must).toContain(must);
    }
  });

  it("la ayuda de vistas no promete nada que el motor no haga: el tope de la caché es el del código", () => {
    const rust = readFileSync(new URL("../src-tauri/src/thumbs.rs", import.meta.url), "utf8");
    expect(rust).toContain("DEFAULT_LIMIT: u64 = 500 * 1024 * 1024");
    expect(rust).toContain("Los PDFs cifrados no se cachean en disco");
  });

  it("la ayuda de originales explica las tres opciones, la carpeta y las garantías de seguridad", () => {
    const text = allText(topicById("originales")!).join(" ");
    for (const must of ["Dejarlos donde están", "Copiarlos a una carpeta", "Moverlos a una carpeta", "Procesados", "sellaron", "cancel", "verificad", "sufijo", "cambió"]) {
      expect(text, must).toContain(must);
    }
    // La promesa central: nunca se retira un original sin copia verificada.
    expect(text).toMatch(/nunca se borra/i);
  });

  it("la carpeta por defecto que dice la ayuda es la que usa el motor", () => {
    const rust = readFileSync(new URL("../src-tauri/src/originals.rs", import.meta.url), "utf8");
    expect(rust).toContain('join("Procesados")');
  });

  it("la ayuda del reporte describe el CSV real y los marcadores, sin prometer lo que no hay", () => {
    const text = allText(topicById("reporte")!).join(" ");
    for (const must of ["Reporte", "Una fila por documento", "pagina_inicio_en_lote", "destino_original", "Añadir marcadores por documento", "primera página", "nombre del archivo"]) {
      expect(text, must).toContain(must);
    }
    // Los marcadores que ya traía cada PDF se conservan anidados (lote B2).
    expect(text).toMatch(/anidados/i);
  });

  it("las columnas del CSV que cita la ayuda existen en report.ts", () => {
    const ts = readFileSync(new URL("./report.ts", import.meta.url), "utf8");
    const text = allText(topicById("reporte")!).join(" ");
    for (const col of text.match(/[a-z]+(?:_[a-z]+)+/g) ?? []) expect(ts, col).toContain(`"${col}"`);
  });

  it("la ayuda de abrir desde otra aplicación explica la sintaxis, las opciones, la ventana única y que nunca une sola (spec E)", () => {
    const text = allText(topicById("otraApp")!).join(" ");
    for (const must of ["Abrir con", "[opciones] [--] [ruta …]", "--dest", "--profile", "Unir", "contraseñas", "al frente", "Añadirlos", "relativas", "de red"]) {
      expect(text, must).toContain(must);
    }
  });

  it("la ayuda de la carpeta vigilada explica estabilidad, mínimo, temporizador, pendientes, cola, rechazos, pausas y la nube (spec G)", () => {
    const text = allText(topicById("vigilancia")!).join(" ");
    for (const must of ["Ctrl + 6", "Vigilar ahora", "Esperar a que se estabilice", "a medio copiar", "Mínimo de documentos", "Ejecutar aunque falten documentos tras", "cada 2 segundos", "no lo vuelve a unir", "Pendientes de la vigilancia", "Abrir en un lote", "Cifrar los lotes", "En cola", "Automática (carpeta vigilada)", "de red", "C:\\", "USB", "3 fallos", "solo en línea", "minimizada", "Reanudar al abrir la aplicación", "Detener"]) {
      expect(text, must).toContain(must);
    }
  });

  it("la ayuda de la bandeja dice que viene apagada, qué hace la X y cómo se sale sin cortar una unión", () => {
    const text = allText(topicById("bandeja")!).join(" ");
    for (const must of ["Mantener en la bandeja al cerrar", "apagado", "oculta la ventana", "Abrir", "Salir", "Seguir uniendo", "Cancelar y cerrar"]) {
      expect(text, must).toContain(must);
    }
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
  it("indexa título, introducción y la regla de cada escenario del tema de ejemplos", () => {
    expect(searchTopics("Ejemplos de lotes").map((t) => t.id)).toContain("ejemplos");
    expect(searchTopics("mismo calculo que usa al unir").map((t) => t.id)).toContain("ejemplos");
    for (const rule of ["Si el siguiente no cabe, el lote se cierra", "holgura del 5 %", "unos cuantos más adelante", "piezas equilibradas", "es el resto"]) {
      expect(searchTopics(rule).map((t) => t.id), rule).toContain("ejemplos");
    }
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

describe("tema «Reporte y marcadores» (lote B2)", () => {
  const text = () => allText(topicById("reporte")!).join(" ");
  it("documenta los reportes automáticos, las columnas del spec, los opcionales y lo que no se conserva", () => {
    for (const s of [
      "Reporte_", "Pendientes_", "Resumen_", "sha256", "documento · ruta · causa · detalle", "excede el límite", "Verificar duplicados",
      "metadatos", "ValiLote", "ValiFecha", "hoja índice", "anidados", "Guardar también un resumen",
    ]) {
      expect(text(), s).toContain(s);
    }
  });
  it("lista las columnas del reporte en el orden del spec", () => {
    expect(text()).toContain("lote, archivo_salida, orden_en_lote, orden_original, documento, ruta_original, paginas, pagina_inicio_en_lote, pagina_fin_en_lote, peso_bytes, sha256, estado, nota y destino_original");
  });
  it("ya no dice que los marcadores de origen se pierden", () => {
    expect(text()).not.toContain("no se conservan en el lote");
  });
});

describe("temas de perfiles e historial (lote D)", () => {
  const text = (id: string) => allText(topicById(id)!).join(" ");

  it("los atajos Ctrl+3 y Ctrl+4 están en Primeros pasos y coinciden con navigation.ts", () => {
    const keys = topicById("empezar")!.shortcuts!;
    expect(keys).toContainEqual(["Ctrl + 3", "Ir a Perfiles"]);
    expect(keys).toContainEqual(["Ctrl + 4", "Ir a Historial"]);
    const nav = readFileSync(new URL("./navigation.ts", import.meta.url), "utf8");
    expect(nav).toContain('["batch", "docs", "profiles", "history", "settings", "watch"]');
    expect(keys).toContainEqual(["Ctrl + 6", "Ir a Vigilancia"]);
  });

  it("perfiles: qué guardan, qué no, el predeterminado, crear, aplicar con confirmación, activo/modificado y dónde viven", () => {
    for (const must of [
      "Predeterminado", "Crear desde las reglas actuales", "Aplicar al lote", "Perfil", "modificado", "Renombrar", "Duplicar", "Eliminar",
      "Actualizar con las reglas actuales", "confirmación", "contraseñas", "dañado", "versión más nueva", "Ctrl + 3", "60 caracteres",
    ]) {
      expect(text("perfiles"), must).toContain(must);
    }
    // Lo que nunca se guarda en un perfil.
    expect(text("perfiles")).toMatch(/no guarda[^.]*contraseñas/i);
    expect(text("perfiles")).toMatch(/Guardar en/);
  });

  it("perfiles: lo que dice que guarda es lo que guarda el código", () => {
    const ts = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
    expect(ts).toContain("export const MAX_NAME = 60");
    const keys = ts.split("RULE_KEYS = [")[1].split("] as const")[0];
    for (const key of ["maxPages", "maxBytes", "slackPercent", "order", "layout", "template", "conflict", "originals", "bookmarks", "indexSheet", "lotMetadata", "summary", "checkDuplicates"]) {
      expect(keys, key).toContain(`"${key}"`);
    }
    for (const key of ["destination", "view", "onboarded"]) expect(keys, key).not.toContain(key);
  });

  it("historial: qué registra, resultados, acciones, límite y garantías", () => {
    for (const must of [
      "Correcta", "Con avisos", "Fallida", "Cancelada", "Abrir carpeta de destino", "Abrir ubicación", "Ver reporte", "Borrar esta ejecución",
      "Vaciar historial", "200", "más antiguas", "contraseñas", "Ctrl + 4", "dañado", "duración", "pendientes",
    ]) {
      expect(text("historial"), must).toContain(must);
    }
    expect(text("historial")).toMatch(/también.*(avisos|cancel)/i);
  });

  it("historial: el límite por defecto y las opciones que dice la ayuda son los del código", () => {
    const ts = readFileSync(new URL("./history.ts", import.meta.url), "utf8");
    expect(ts).toContain("DEFAULT_HISTORY_LIMIT = 200");
    expect(ts).toContain("[50, 100, 200, 500, 1000]");
    expect(text("historial")).toContain("50, 100, 200, 500 o 1000");
  });
});

describe("DOCS: cierre del MVP (lote E)", () => {
  const text = (id: string) => allText(topicById(id)!).join(" ");
  it("los atajos de la ayuda existen en el código: Ctrl+K (paleta) y Ctrl+V (pegar rutas)", () => {
    const keys = topicById("empezar")!.shortcuts!.map(([k]) => k);
    expect(keys).toContain("Ctrl + K");
    expect(keys).toContain("Ctrl + V");
    expect(readFileSync(new URL("./App.tsx", import.meta.url), "utf8")).toContain('"ctrl+k"');
    expect(readFileSync(new URL("./paste.ts", import.meta.url), "utf8")).toContain('"paste"');
  });
  it("documenta el orden manual y el teclado de la lista", () => {
    expect(text("orden")).toMatch(/Manual/);
    expect(text("orden")).toMatch(/Alt [+] ↑/);
    for (const k of ["flechas", "Espacio", "Intro", "Supr"]) expect(text("agregar")).toContain(k);
  });
  it("documenta el tema y la carpeta «Unidos» por defecto", () => {
    expect(text("vistas")).toMatch(/Tema claro, oscuro o del sistema/);
    expect(text("vistas")).toMatch(/Rejilla de cientos de documentos/);
    expect(text("menu")).toContain("Mayús + F10");
    expect(text("menu")).toMatch(/Mover a otro lote/);
    expect(text("duplicados")).toMatch(/Revisar duplicados/);
    expect(text("duplicados")).toContain("Ctrl + Z");
    expect(text("empezar")).toMatch(/«Unidos»/);
  });
  it("el aviso de un original que desapareció dice lo que hace el motor: se excluye y el resto del lote se une", () => {
    expect(text("problemas")).toMatch(/se excluye de su lote/);
    expect(text("problemas")).not.toMatch(/ese lote no se une: vuelve a agregar/);
  });
});

describe("ayuda de cifrado y verificación", () => {
  const text = () => allText(topicById("cifrado")!).join(" ");
  it("explica que la contraseña no se guarda, el último paso y los tres niveles", () => {
    expect(text()).toContain("no se guarda");
    expect(text()).toContain("último paso");
    for (const w of ["Rápida", "Estándar", "Completa", "AES-256", "verificacion"]) expect(text()).toContain(w);
  });
  it("nunca incluye una contraseña de ejemplo", () => {
    expect(text()).not.toMatch(/clave-e2e/);
  });
});

describe("tema «Firmas, XFA y capas»", () => {
  it("explica qué conserva la unión y qué no, según lo medido (spec §17 R2)", () => {
    const text = allText(topicById("conservar")!).join(" ");
    for (const want of ["deja de ser válida", "descarta", "todo se ve", "Los originales nunca se modifican", "nota"]) expect(text).toContain(want);
    expect(searchTopics("XFA").map((t) => t.id)).toContain("conservar");
  });
});
