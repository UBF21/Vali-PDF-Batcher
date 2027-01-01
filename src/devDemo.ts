import i18next from "i18next";
/**
 * MODO DEMOSTRACIÓN solo para desarrollo: permite ver la app completa en un navegador (pnpm dev → http://localhost:1420),
 * donde no existe el puente de Tauri. Simula los comandos del motor, los eventos y los diálogos.
 *
 * Uso (solo con `pnpm dev`, nunca en la ventana real ni en producción):
 *   http://localhost:1420/?demo            arranca con la bienvenida cerrada y 17 documentos de demostración cargados
 *   http://localhost:1420/?demo=vacio      arranca vacía (bienvenida cerrada, destino ya elegido)
 *   Variantes que pulsan «Unir» solas y llegan al final (cada una con su pantalla de resultado):
 *   ?demo=exito            solo documentos sanos; todo se une, reportes guardados y originales copiados
 *   ?demo=avisos           (alias: ?demo=resultado) un protegido y un dañado quedan como pendientes
 *   ?demo=danado           sanos + un dañado (sin protegido): pendiente «Dañado»
 *   ?demo=fallo            el lote 1 se sella y los demás fallan al escribir (motivo legible, reintentar)
 *   ?demo=fallo-medio      solo falla el lote 2 (fallo intermitente): los demás se sellan
 *   ?dupes=N               (con ?docs=N > 17) los N primeros pares de documentos añadidos son copias exactas: sirve para revisar duplicados en bloque
 *   ?docs=N  ?paginas=N    (con cualquier variante) N documentos y N páginas por lote como máximo (cuántos lotes salen)
 *   &lento                 (con cualquier variante) cada documento tarda ~1 s: para verlo todo con calma
 *   ?demo=fallo-total      todos los lotes fallan y la unión devuelve un error
 *   ?demo=cancelado        se cancela tras el primer lote: «Unión cancelada», con lotes sellados
 *   ?demo=recorte          el lote 2 pesa más que el límite de peso: se re-corta en 2 y 2b (éxito limpio, con la tarjeta «Re-cortado por peso»)
 *   ?demo=recorte-aviso    igual, y además el lote 3 es un único documento que sigue pesando de más: sellado con aviso
 *   ?demo=vacio-resultado  solo protegido y dañado: no se puede formar ningún lote (Unir desactivado)
 *   http://localhost:1420/                 sin parámetro también entra en demo (por defecto si no hay Tauri)
 * Contraseña del PDF cifrado de práctica: «ejemplo123». Los ajustes, perfiles e historial se guardan en localStorage
 * (clave `vali-demo:*`); para reiniciar: localStorage.clear() o ?demo&reset.
 *
 * `main.tsx` lo importa dinámicamente solo si `import.meta.env.DEV` y no existe `window.__TAURI_INTERNALS__`.
 */
import type { DocInfo, DocStatus, DocumentDetails, Finished, LotResult, MergeRequest, OrderedPlan, OrderKey, PlanConfig, SampleSet } from "./types";
import { drawInvoice } from "./devDemoThumb";
import { planDemo, rng, sortDocs } from "./devDemoPlan";

export { naturalCmp, planDemo, sortDocs } from "./devDemoPlan";

export const DEMO_PASSWORD = "ejemplo123";
export const DEMO_FOLDER = "C:\\Demo\\Facturas";
export const DEMO_DEST = "C:\\Demo\\Salida";

interface Entry {
  info: DocInfo;
  /** Pistas del contenido: dos entradas con la misma clave son duplicados exactos. */
  key: string;
  /** Páginas que tendrá al desbloquear (solo cifrado). */
  hiddenPages?: number;
  kind: "ok" | "encrypted" | "corrupt";
}

const KB = 1024;
const T0 = 1_735_689_600; // 2025-01-01 UTC

/** Límite de peso de las variantes de re-corte (10 MB). */
const DEMO_LIMIT_BYTES = 10 * 1024 * 1024;

/** Variantes de ?demo=… (ver la cabecera). «resultado» es alias de «avisos». */
export type DemoMode = "" | "vacio" | "resultado" | "avisos" | "exito" | "danado" | "fallo" | "fallo-medio" | "fallo-total" | "cancelado" | "recorte" | "recorte-aviso" | "vacio-resultado";

/** Documentos que carga cada variante. */
export function selectForMode(mode: string, all: Entry[]): Entry[] {
  const noDup = all.filter((e) => e.info.name === e.key && !e.info.readOnly);
  if (mode === "exito" || mode === "recorte" || mode === "recorte-aviso" || mode === "fallo" || mode === "fallo-medio" || mode === "fallo-total" || mode === "cancelado") return noDup.filter((e) => e.kind === "ok");
  if (mode === "danado") return noDup.filter((e) => e.kind !== "encrypted");
  if (mode === "vacio-resultado") return all.filter((e) => e.kind !== "ok");
  return all;
}

/** Con ?docs=N menor que el catálogo, solo los N primeros documentos sanos y distintos. */
export function limitDocs(all: Entry[], n: number): Entry[] {
  if (!(n > 0) || n >= all.length) return all;
  return all.filter((e) => e.kind === "ok" && e.info.name === e.key && !e.info.readOnly).slice(0, n);
}

/** Ajustes que fuerza la variante (varios lotes para que haya éxito/fallo/cancelación parciales). */
export function modeSettings(mode: string): Record<string, unknown> {
  if (mode === "recorte" || mode === "recorte-aviso") return { maxPages: 20, maxBytes: DEMO_LIMIT_BYTES, recutByWeight: true };
  if (["exito", "fallo", "fallo-medio", "fallo-total", "cancelado", "danado"].includes(mode)) return { maxPages: 20, ...(mode === "exito" ? { originals: "copy", summary: true } : {}) };
  return {};
}

/** ¿La variante pulsa «Unir» sola? */
export function autoRuns(mode: string): boolean {
  return !["", "vacio", "vacio-resultado"].includes(mode);
}

/** Un lote falla al escribirse: todos en «fallo-total», del segundo en adelante en «fallo», solo el segundo en «fallo-medio». */
export function failsLot(mode: string, n: number): boolean {
  return mode === "fallo-total" || (mode === "fallo" && n >= 2) || (mode === "fallo-medio" && n === 2);
}

const singleText = (): string => i18next.t("engine.recut.singleDoc", { real: Math.round(DEMO_LIMIT_BYTES * 1.2), max: DEMO_LIMIT_BYTES });

/** ¿Este lote se re-corta por peso en la variante? (solo con 2 documentos o más: uno solo no se parte). */
export function recutsLot(mode: string, n: number, docs: number): boolean {
  return (mode === "recorte" || mode === "recorte-aviso") && n === 2 && docs >= 2;
}

/** Las dos partes de un lote re-cortado: la mitad de los documentos en cada una, con el peso real frente al límite. */
export function recutParts(n: number, docs: LotResult["docs"] & object, dest: string, limit: number): LotResult[] {
  const cut = Math.ceil(docs.length / 2);
  const firstBytes = Math.round(limit * 1.14);
  const halves = [docs.slice(0, cut), docs.slice(cut)];
  return halves.map((part, i) => {
    const pages = part.reduce((a, d) => a + d.pages, 0);
    const file = `Lote_${String(n).padStart(3, "0")}${i > 0 ? "b" : ""}_p${pages}.pdf`;
    return {
      n,
      part: i + 1,
      file,
      output: `${dest}\\${file}`,
      pages,
      bytes: Math.round(i === 0 ? limit * 0.64 : limit * 0.46),
      status: "sealed" as const,
      error: null,
      recut: { firstBytes, limitBytes: limit, attempts: 1, head: i === 0, parts: 2 },
      docs: part.map((d, k) => {
        const start = part.slice(0, k).reduce((a, x) => a + x.pages, 0) + 1;
        return { ...d, startPage: start, endPage: start + d.pages - 1 };
      }),
    };
  });
}

/** Catálogo de documentos de demostración (determinista). */
export function buildDemoCatalog(total = 17, dupePairs = 0): Entry[] {
  const r = rng(42);
  const out: Entry[] = [];
  const mk = (i: number, ruc: string, serie: string, kind: Entry["kind"], opts: Partial<DocInfo> = {}, key?: string) => {
    const name = `${String(i).padStart(3, "0")}_${ruc}_FAC_${serie}.pdf`;
    const pages = 1 + Math.floor(r() * 6);
    const size = Math.round((40 + r() * 860) * KB);
    const status: DocStatus = kind === "ok" ? "ok" : kind === "encrypted" ? "needsPassword" : "corrupt";
    const info: DocInfo = {
      path: `${DEMO_FOLDER}\\${name}`,
      name,
      size,
      pages: kind === "ok" ? pages : null,
      status,
      modified: T0 + i * 86_400 + Math.floor(r() * 80_000),
      created: T0 + i * 86_400 - 3600,
      ...opts,
    };
    out.push({ info, key: key ?? name, kind, hiddenPages: kind === "encrypted" ? pages : undefined });
    return out[out.length - 1];
  };
  const rucs = ["20100010217", "20512345678", "20601234567", "10456789012", "20387654321"];
  for (let i = 1; i <= 14; i++) {
    const kind: Entry["kind"] = i === 7 ? "encrypted" : i === 11 ? "corrupt" : "ok";
    mk(i, rucs[i % rucs.length], `F00${i % 3}-${String(6226 + i * 7).padStart(8, "0")}`, kind);
  }
  // Un duplicado exacto del documento 3 (mismo contenido, otro nombre) y dos extra para completar la lista.
  const third = out[2];
  const dup = mk(15, rucs[3 % rucs.length], "F003-00006226_copia", "ok", { size: third.info.size, pages: third.info.pages }, third.key);
  dup.info.size = third.info.size;
  mk(16, rucs[1], "F002-00006300", "ok");
  mk(17, rucs[2], "F002-00006311", "ok", { readOnly: true });
  // Con ?docs=N mayor que 17 se añaden documentos sanos (para ver listas y escenas grandes).
  for (let i = 18; i <= total; i++) {
    // Con ?dupes=N, los primeros N pares de documentos añadidos son copias exactas (mismo contenido, otro nombre).
    const prev = out[out.length - 1];
    const copy = (i - 18) % 2 === 1 && (i - 19) / 2 < dupePairs && prev?.kind === "ok";
    const serie = `F00${i % 3}-${String(6226 + i * 7).padStart(8, "0")}`;
    if (!copy) mk(i, rucs[i % rucs.length], serie, "ok");
    else mk(i, rucs[i % rucs.length], `${serie}_copia`, "ok", { size: prev.info.size, pages: prev.info.pages }, prev.key);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

type Win = Window & Record<string, unknown>;
type Handler = (cmd: string, args: Record<string, unknown>) => unknown | Promise<unknown>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function storageGet(name: string): unknown {
  try {
    const raw = localStorage.getItem(`vali-demo:${name}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function storageSet(name: string, data: unknown) {
  try {
    localStorage.setItem(`vali-demo:${name}`, JSON.stringify(data));
  } catch {
    /* sin almacenamiento: queda solo en memoria de la sesión */
  }
}

/** Instala el puente simulado. Devuelve false (sin tocar nada) si existe el puente real, o bajo vitest. */
export function installDevDemo(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Win;
  if (w.__TAURI_INTERNALS__) return false;
  if (typeof process !== "undefined" && (process.env?.VITEST || process.env?.NODE_ENV === "test")) return false;

  const params = new URLSearchParams(location.search);
  const mode = params.get("demo") ?? "";
  if (params.has("reset")) {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith("vali-demo:")).forEach((k) => localStorage.removeItem(k));
    } catch {
      /* nada */
    }
  }

  // ?lento alarga la unión simulada (para ver la pantalla «uniendo» con calma).
  const slow = params.has("lento");
  // ?docs=N fija cuántos documentos hay; ?paginas=N, el máximo de páginas por lote (cuántos lotes salen).
  const docsN = Number(params.get("docs")) || 0;
  const pagesN = Number(params.get("paginas")) || 0;
  const catalog = limitDocs(selectForMode(mode, buildDemoCatalog(Math.max(17, docsN), Number(params.get("dupes")) || 0)), docsN);
  const byPath = new Map(catalog.map((e) => [e.info.path, e]));
  const unlocked = new Set<string>();
  const memory = new Map<string, unknown>();

  // Callbacks y oyentes de eventos (lo que usan core.transformCallback y event.listen).
  const callbacks = new Map<number, (d: unknown) => void>();
  let nextId = 1;
  const listeners = new Map<string, Map<number, number>>(); // evento → (eventId → callbackId)
  const emit = (event: string, payload: unknown) => {
    listeners.get(event)?.forEach((cbId, eventId) => callbacks.get(cbId)?.({ event, id: eventId, payload }));
  };

  const toast = (msg: string) => console.info(`[demo] ${msg}`);
  let cancelled = false;
  let paused = false;

  const analyze = (paths: string[], passwords: Record<string, string>): DocInfo[] =>
    paths.map((p) => {
      const e = byPath.get(p);
      if (!e) return { path: p, name: p.split(/[\\/]/).pop() ?? p, size: 0, pages: null, status: "unreadable", modified: 0 };
      if (e.kind === "encrypted") {
        const given = passwords[p];
        if (given === undefined) return { ...e.info };
        if (given === DEMO_PASSWORD) return { ...e.info, status: "ok", pages: e.hiddenPages ?? 1 };
        return { ...e.info, status: "wrongPassword" };
      }
      return { ...e.info };
    });

  const commands: Record<string, Handler> = {
    expand_paths: (_c, a) => {
      const paths = (a.paths as string[]) ?? [];
      const out = new Set<string>();
      for (const p of paths) {
        if (byPath.has(p)) out.add(p);
        else if (!/\.pdf$/i.test(p)) catalog.forEach((e) => out.add(e.info.path));
      }
      return [...out];
    },
    analyze_pdfs: async (_c, a) => {
      const paths = a.paths as string[];
      const passwords = (a.passwords as Record<string, string>) ?? {};
      for (let i = 0; i < paths.length; i += 4) {
        await sleep(15);
        emit("analyze-progress", { done: Math.min(i + 4, paths.length), total: paths.length });
      }
      Object.entries(passwords).forEach(([p, pw]) => pw === DEMO_PASSWORD && unlocked.add(p));
      return analyze(paths, passwords);
    },
    plan_lots: (_c, a) => {
      const { docs, config, order, descending } = a as { docs: DocInfo[]; config: PlanConfig; order: OrderKey; descending: boolean };
      const sorted = sortDocs(docs, order, descending);
      return { docs: sorted, plan: planDemo(sorted, config) } satisfies OrderedPlan;
    },
    check_template: (_c, a) => {
      const t = String(a.template ?? "");
      if (!t.trim()) throw i18next.t("data.demo.templateEmpty");
      if (/[<>:"/\\|?*]/.test(t.replace(/\{[^}]*\}/g, ""))) throw i18next.t("data.demo.templateChars");
      return null;
    },
    find_duplicates: (_c, a) => {
      const groups = new Map<string, string[]>();
      for (const p of a.paths as string[]) {
        const e = byPath.get(p);
        if (e && e.kind === "ok") groups.set(e.key, [...(groups.get(e.key) ?? []), p]);
      }
      return [...groups.values()].filter((g) => g.length > 1);
    },
    create_sample_pdfs: () => {
      const enc = catalog.find((e) => e.kind === "encrypted")!.info.name;
      const bad = catalog.find((e) => e.kind === "corrupt")!.info.name;
      return { paths: catalog.map((e) => e.info.path), password: DEMO_PASSWORD, encrypted: enc, damaged: bad, destination: DEMO_DEST } satisfies SampleSet;
    },
    thumbnail: async (_c, a) => {
      const p = String(a.path);
      const e = byPath.get(p);
      const locked = e?.kind === "encrypted" && !a.password && !unlocked.has(p);
      if (e?.kind === "corrupt") throw i18next.t("data.demo.thumbCorrupt");
      await sleep(60 + Math.random() * 120);
      return drawInvoice(e?.info.name ?? p, Number(a.width) || 160, !!locked);
    },
    document_details: (_c, a): DocumentDetails => {
      const e = byPath.get(String(a.path));
      const base = { pageWidthPt: null, pageHeightPt: null, pageFormat: null, pdfVersion: null, size: e?.info.size ?? 0, modified: e?.info.modified ?? 0 };
      if (!e) return { ...base, pages: null, encrypted: false, encryption: null, locked: false, problem: i18next.t("data.demo.notFound") };
      if (e.kind === "corrupt") return { ...base, pages: null, encrypted: false, encryption: null, locked: false, problem: i18next.t("data.demo.corrupt") };
      if (e.kind === "encrypted" && a.password !== DEMO_PASSWORD)
        return { ...base, pages: null, encrypted: true, encryption: "AES-256", locked: true, problem: null };
      return { ...base, pages: e.info.pages ?? e.hiddenPages ?? 1, pageWidthPt: 595.3, pageHeightPt: 841.9, pageFormat: "A4", pdfVersion: "1.7", encrypted: e.kind === "encrypted", encryption: e.kind === "encrypted" ? "AES-256" : null, locked: false, problem: null };
    },
    // Tamaños de ejemplo: casi todo A4, alguna Carta y alguna apaisada, para que la vista previa de «Tamaño de página» tenga algo que contar.
    page_sizes: (_c, a): [number, number][] => {
      const e = byPath.get(String(a.path));
      const n = e?.info.pages ?? e?.hiddenPages ?? 1;
      return Array.from({ length: n }, (_, i): [number, number] => (i % 7 === 6 ? [841.9, 595.3] : i % 5 === 4 ? [612, 792] : [595.3, 841.9]));
    },
    load_store: (_c, a) => storageGet(String(a.name)) ?? memory.get(String(a.name)) ?? null,
    save_store: (_c, a) => {
      memory.set(String(a.name), a.data);
      storageSet(String(a.name), a.data);
      return null;
    },
    backup_store: () => null,
    export_text: (_c, a) => toast(`export_text → ${a.path} (${String(a.content).length} caracteres, no se escribe en el navegador)`),
    // Abrir y mostrar: el motor valida y abre desde Rust (aquí solo se anota).
    open_folder: (_c, a) => toast(`open_folder → ${a.path}`),
    reveal_in_folder: (_c, a) => toast(`reveal_in_folder → ${a.path}`),
    open_document: (_c, a) => toast(`open_document → ${a.path}`),
    // Sin archivos previos en la demo: nada que sobrescribir.
    list_conflicts: () => [],
    cancel_merge: () => {
      cancelled = true;
    },
    pause_merge: (_c, a) => {
      paused = !!a.paused;
    },
    start_merge: (_c, a) => {
      void runMerge((a as { request: MergeRequest }).request);
      return null;
    },
    "plugin:dialog|open": (_c, a) => {
      const o = (a.options ?? {}) as { directory?: boolean; multiple?: boolean };
      if (o.directory) return DEMO_FOLDER;
      const all = catalog.map((e) => e.info.path);
      return o.multiple ? all : all[0];
    },
    "plugin:dialog|save": (_c, a) => `C:\\Demo\\Salida\\${((a.options ?? {}) as { defaultPath?: string }).defaultPath ?? "reporte.csv"}`,
    "plugin:dialog|message": () => null,
    "plugin:dialog|ask": () => true,
    "plugin:dialog|confirm": () => true,
    "plugin:event|listen": (_c, a) => {
      const event = String(a.event);
      const eventId = nextId++;
      if (!listeners.has(event)) listeners.set(event, new Map());
      listeners.get(event)!.set(eventId, a.handler as number);
      return eventId;
    },
    "plugin:event|unlisten": (_c, a) => {
      listeners.get(String(a.event))?.delete(Number(a.eventId));
      return null;
    },
    "plugin:event|emit": (_c, a) => emit(String(a.event), a.payload),
  };

  async function runMerge(req: MergeRequest) {
    cancelled = false;
    paused = false;
    const total = req.lots.reduce((s, l) => s + l.inputs.reduce((p, i) => p + i.pages, 0), 0) || 1;
    const results: LotResult[] = [];
    let pagesDone = 0;
    let pdfsDone = 0;
    const dest = req.dest || DEMO_DEST;
    // Igual que el motor real: cada evento lleva el desenlace de los lotes ya tratados.
    let extra = 0;
    const progress = (phase: string, lot: number) =>
      emit("merge-progress", {
        phase,
        lot,
        lotsTotal: req.lots.length + extra,
        extraLots: extra,
        pdfsDone,
        pagesDone,
        lotsSealed: results.filter((r) => r.status === "sealed").length,
        pct: pagesDone / total,
        outcomes: results.map((r) => ({ n: r.n, status: r.status, part: r.part ?? 1 })),
      });
    // Analizar (verificar documentos) y Agrupar (fijar el plan), como los anuncia el motor al empezar.
    const docsTotal = req.lots.reduce((s, l) => s + l.inputs.length, 0);
    progress("analyze", 0);
    await sleep(slow ? 1200 : 350);
    emit("merge-progress", { phase: "analyze", lot: 0, lotsTotal: req.lots.length, pdfsDone: docsTotal, pagesDone: 0, lotsSealed: 0, pct: 0, outcomes: [] });
    await sleep(slow ? 900 : 200);
    progress("group", 0);
    await sleep(slow ? 1200 : 350);
    for (const lot of req.lots) {
      if (cancelled) break;
      while (paused && !cancelled) await sleep(150);
      progress("merge", lot.n);
      let page = 1;
      const docs = [];
      for (const inp of lot.inputs) {
        while (paused && !cancelled) await sleep(150);
        if (cancelled) break;
        await sleep(slow ? 900 : 160);
        pagesDone += inp.pages;
        pdfsDone += 1;
        docs.push({
          name: inp.path.split(/[\\/]/).pop() ?? inp.path,
          path: inp.path,
          pages: inp.pages,
          startPage: page,
          endPage: page + inp.pages - 1,
          size: inp.size,
          original: req.originals === "keep" ? null : { target: `${req.originalsDir || dest + "\\Procesados"}\\${inp.path.split(/[\\/]/).pop()}`, error: null },
        });
        page += inp.pages;
        progress("merge", lot.n);
      }
      if (cancelled) break;
      if (recutsLot(mode, lot.n, docs.length)) {
        // El primer intento pesó más que el límite: se anuncia el re-corte y el lote queda en dos partes (2 y 2b).
        extra += 1;
        progress("recut", lot.n);
        await sleep(slow ? 1500 : 450);
        results.push(...recutParts(lot.n, docs, dest, req.extras.rules.maxBytes ?? DEMO_LIMIT_BYTES));
        progress("seal", lot.n);
        continue;
      }
      if (failsLot(mode, lot.n)) {
        results.push({ n: lot.n, file: null, pages: 0, bytes: 0, status: "failed", error: i18next.t("data.demo.diskFull", { dest }), errorMsg: { code: "data.demo.diskFull", params: { dest } }, docs: [] });
        progress("seal", lot.n);
        continue;
      }
      const pages = page - 1;
      const file = `Lote_${String(lot.n).padStart(3, "0")}_p${pages}.pdf`;
      const withWarning = req.extras.leftOut.length > 0 && lot.n === req.lots.length;
      const singleWarn = mode === "recorte-aviso" && lot.n === 3;
      results.push({
        n: lot.n,
        file,
        output: `${dest}\\${file}`,
        pages,
        bytes: Math.round(lot.inputs.reduce((s, i) => s + i.size, 0) * 0.97),
        status: "sealed",
        error: null,
        warning: withWarning ? i18next.t("data.demo.noBookmarks") : singleWarn ? singleText() : null,
        warningMsgs: withWarning ? [{ code: "data.demo.noBookmarks", params: {} }] : singleWarn ? [{ code: "engine.recut.singleDoc", params: { real: String(Math.round(DEMO_LIMIT_BYTES * 1.2)), max: String(DEMO_LIMIT_BYTES) } }] : [],
        exceeds: req.extras.exceeds.includes(lot.n),
        docs,
      });
      progress("seal", lot.n);
      if (mode === "cancelado" && lot.n === 1) cancelled = true;
    }
    // Guardar: huellas, originales y reportes, solo si hay algo sellado (como el motor real).
    if (results.length) {
      const last = results[results.length - 1].n;
      progress("save", last);
      await sleep(slow ? 900 : 150);
      if (!cancelled && req.originals !== "keep") {
        progress("originals", last);
        await sleep(slow ? 900 : 150);
      }
      progress("reports", last);
      await sleep(slow ? 900 : 150);
    }
    const finished: Finished = {
      results,
      cancelled,
      error: mode === "fallo-total" ? i18next.t("data.demo.diskFull", { dest }) : null,
      originals: req.originals === "keep" || results.length === 0 ? null : { mode: req.originals, dir: req.originalsDir || `${dest}\\Procesados` },
      reports: results.length
        ? {
            dir: dest,
            files: [
              { kind: "report", path: `${dest}\\Reporte_demo.csv` },
              ...(req.extras.leftOut.length ? [{ kind: "pending" as const, path: `${dest}\\Pendientes_demo.csv` }] : []),
              ...(req.extras.summary ? [{ kind: "summary" as const, path: `${dest}\\Resumen_demo.csv` }] : []),
            ],
            errors: [],
          }
        : null,
    };
    await sleep(200);
    emit("merge-finished", finished);
  }

  const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
    const h = commands[cmd];
    if (!h) {
      console.warn(`[demo] comando sin simular: ${cmd}`);
      return null;
    }
    if (cmd === "load_store" && args.name === "settings") {
      const stored = (await h(cmd, args)) as object | null;
      return { onboarded: true, destination: DEMO_DEST, ...(stored ?? {}), ...modeSettings(mode), ...(pagesN > 0 ? { maxPages: pagesN } : {}) };
    }
    return h(cmd, args);
  };

  w.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback: (cb: (d: unknown) => void) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    unregisterCallback: (id: number) => void callbacks.delete(id),
    runCallback: (id: number, data: unknown) => callbacks.get(id)?.(data),
    callbacks,
    convertFileSrc: (p: string, protocol = "asset") => `${protocol}://localhost/${encodeURIComponent(p)}`,
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" }, windows: [{ label: "main" }], webviews: [{ windowLabel: "main", label: "main" }] },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (event: string, id: number) => void listeners.get(event)?.delete(id) };

  console.info(`[demo] Modo demostración (navegador) activo${mode ? ` · ?demo=${mode}` : ""}. Contraseña del PDF cifrado: ${DEMO_PASSWORD}`);

  // Carga automática: espera a que la interfaz escuche «soltar archivos» y simula que el usuario soltó los documentos.
  if (mode !== "vacio") {
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (listeners.get("tauri://drag-drop")?.size) {
        clearInterval(timer);
        emit("tauri://drag-drop", { paths: [DEMO_FOLDER], position: { type: "Physical", x: 0, y: 0 } });
        if (autoRuns(mode)) autoRun();
      } else if (Date.now() - t0 > 15_000) clearInterval(timer);
    }, 100);
  }
  return true;
}

/** Pulsa «Unir» en cuanto esté habilitado (solo ?demo=resultado). */
function autoRun() {
  const t0 = Date.now();
  const timer = setInterval(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => /^Unir(\s|$)/.test(b.textContent?.trim() ?? "") && !b.disabled);
    if (btn) {
      clearInterval(timer);
      setTimeout(() => btn.click(), 600);
    } else if (Date.now() - t0 > 90_000) clearInterval(timer);
  }, 250);
}
