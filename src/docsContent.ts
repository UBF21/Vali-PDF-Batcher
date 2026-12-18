import { ArrowDownUp, CopyCheck, Eye, FileMinus, MousePointerClick, FilePlus2, FileSignature, FileSpreadsheet, FlaskConical, FolderInput, Expand, Gauge, History, Layers, LayoutGrid, LifeBuoy, Lightbulb, Lock, MonitorDown, PauseCircle, ShieldCheck, Tags, Terminal } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import i18next from "i18next";
import { docsLoaded } from "./i18n/docs";
import { SCENARIO_ORDER } from "./examples/scenarios";

export interface DocItem {
  title: string;
  text: string;
}

export interface DocTopic {
  id: string;
  title: string;
  icon: LucideIcon;
  /** Una frase que explica para qué sirve. */
  lead: string;
  /** Pasos en orden. */
  steps?: DocItem[];
  /** Puntos sueltos, sin orden. */
  points?: DocItem[];
  example?: { from: string; to: string; note: string };
  tip?: string;
  shortcuts?: [keys: string, action: string][];
  /** El contenido lo pinta un componente propio (el laboratorio de ejemplos) en lugar de pasos o puntos. */
  custom?: true;
}

/** Forma de cada tema; el texto vive en el catálogo (`docs.topic.<id>.*`), en el idioma activo al construirlo. */
interface TopicShape {
  id: string;
  icon: LucideIcon;
  steps?: number;
  points?: number;
  example?: true;
  tip?: true;
  shortcuts?: number;
  custom?: true;
}

/**
 * Estructura de la ayuda. Describe solo lo que la aplicación hace hoy: si cambia el motor
 * (src-tauri/src/naming.rs, plan.rs, merge.rs), hay que revisar el catálogo; docsContent.spec.ts vigila las variables de nombre
 * y docsContent.en.spec.ts que el inglés tenga la misma estructura que el español.
 */
export const TOPIC_SHAPES: readonly TopicShape[] = [
  { id: "empezar", icon: Lightbulb, steps: 3, shortcuts: 11, tip: true },
  { id: "agregar", icon: FilePlus2, points: 10 },
  { id: "vistas", icon: LayoutGrid, points: 12 },
  { id: "menu", icon: MousePointerClick, points: 9, shortcuts: 1 },
  { id: "limites", icon: Gauge, points: 9, example: true },
  { id: "ejemplos", icon: FlaskConical, custom: true },
  { id: "orden", icon: ArrowDownUp, points: 6, tip: true },
  { id: "nombre", icon: FileSignature, points: 8, example: true },
  { id: "originales", icon: FolderInput, points: 9, tip: true },
  { id: "reporte", icon: FileSpreadsheet, points: 12 },
  { id: "perfiles", icon: Tags, points: 9, shortcuts: 1, tip: true },
  { id: "historial", icon: History, points: 9, shortcuts: 1 },
  { id: "contrasenas", icon: Lock, points: 9 },
  { id: "duplicados", icon: CopyCheck, points: 8 },
  { id: "blanco", icon: FileMinus, points: 7 },
  { id: "tamano", icon: Expand, points: 6 },
  { id: "cifrado", icon: ShieldCheck, points: 9 },
  { id: "conservar", icon: Layers, points: 6 },
  { id: "cancelar", icon: PauseCircle, points: 5 },
  { id: "bandeja", icon: MonitorDown, points: 5 },
  { id: "otraApp", icon: Terminal, points: 8 },
  { id: "vigilancia", icon: Eye, points: 10 },
  { id: "problemas", icon: LifeBuoy, points: 10 },
];

const pad = (i: number): string => String(i + 1).padStart(2, "0");
const tr = (key: string): string => i18next.t(key as never) as string;

const items = (base: string, count: number | undefined): DocItem[] | undefined =>
  count ? Array.from({ length: count }, (_, i) => ({ title: tr(`${base}.i${pad(i)}.title`), text: tr(`${base}.i${pad(i)}.text`) })) : undefined;

function buildTopic(s: TopicShape): DocTopic {
  const b = `docs.topic.${s.id}`;
  const topic: DocTopic = { id: s.id, title: tr(`${b}.title`), icon: s.icon, lead: tr(`${b}.lead`) };
  const steps = items(`${b}.steps`, s.steps);
  const points = items(`${b}.points`, s.points);
  if (steps) topic.steps = steps;
  if (points) topic.points = points;
  if (s.example) topic.example = { from: tr(`${b}.example.from`), to: tr(`${b}.example.to`), note: tr(`${b}.example.note`) };
  if (s.custom) topic.custom = true;
  if (s.tip) topic.tip = tr(`${b}.tip`);
  if (s.shortcuts) topic.shortcuts = Array.from({ length: s.shortcuts }, (_, i) => [tr(`${b}.shortcuts.k${pad(i)}.keys`), tr(`${b}.shortcuts.k${pad(i)}.action`)]);
  return topic;
}

let cache: { lang: string; topics: DocTopic[] } | null = null;

/**
 * Los temas de la ayuda en el idioma activo (se reconstruyen solo si el idioma cambia). El texto vive en
 * `src/locales/<idioma>.docs.json`, que se descarga al abrir la ayuda (`ensureDocs`): antes de eso no se guarda nada en caché.
 */
export function getDocs(): DocTopic[] {
  const lang = i18next.language;
  if (!docsLoaded(lang)) return TOPIC_SHAPES.map(buildTopic);
  if (!cache || cache.lang !== lang) cache = { lang, topics: TOPIC_SHAPES.map(buildTopic) };
  return cache.topics;
}

/**
 * Compatibilidad: `DOCS` se comporta como el arreglo de temas del idioma activo (cada acceso lo resuelve en ese momento),
 * así `DOCS.map`, `DOCS[0]` o `DOCS.find` siguen funcionando y se repintan al cambiar de idioma.
 */
export const DOCS: DocTopic[] = new Proxy([] as DocTopic[], {
  get: (_target, prop) => Reflect.get(getDocs(), prop),
  has: (_target, prop) => Reflect.has(getDocs(), prop),
});

export const topicById = (id: string): DocTopic | undefined => getDocs().find((t) => t.id === id);

/** La «regla» de cada escenario del laboratorio de ejemplos, en el idioma activo (texto buscable del tema `custom`). */
const labRules = (): string[] => SCENARIO_ORDER.map((id) => tr(`examples.rule.${id}`));

/** Temas que contienen el texto buscado (sin distinguir mayúsculas ni acentos); sin texto, todos. */
export function searchTopics(query: string): DocTopic[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const q = norm(query.trim());
  if (!q) return getDocs();
  return getDocs().filter((t) => {
    const items = [...(t.steps ?? []), ...(t.points ?? [])].flatMap((i) => [i.title, i.text]);
    return norm([t.title, t.lead, t.tip ?? "", ...items, ...(t.custom ? labRules() : [])].join(" ")).includes(q);
  });
}
