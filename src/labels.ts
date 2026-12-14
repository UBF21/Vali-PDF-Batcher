import i18next from "i18next";
import type { ParseKeys } from "i18next";
import type { Conflict, DocStatus, Layout, OrderKey, OriginalsMode, VerifyLevel } from "./types";

/** "1 lote" / "3 lotes" (en el idioma activo). */
export const lotsLabel = (n: number): string => i18next.t("labels.lots", { count: n });
export const pendingLabel = (n: number): string => i18next.t("labels.pending", { count: n });

/** Etiqueta del botón de inicio; neutra si no hay lotes. */
export const startLabel = (n: number): string => (n > 0 ? i18next.t("labels.startN", { lots: lotsLabel(n) }) : i18next.t("labels.start"));

export const selectedLabel = (n: number): string => i18next.t("labels.selected", { count: n });

const LEFT_OUT_KEY = {
  ok: "engine.report.reason.pending",
  needsPassword: "engine.report.reason.protected",
  wrongPassword: "engine.report.reason.protected",
  corrupt: "engine.report.reason.corrupt",
  unreadable: "engine.report.reason.unreadable",
  zeroPages: "engine.report.reason.zeroPages",
  cloudOnly: "engine.report.reason.cloudOnly",
  inUse: "engine.report.reason.inUse",
  allBlank: "engine.report.reason.allBlank",
} as const satisfies Record<DocStatus, string>;
/** Motivo por el que un pendiente quedó fuera de la unión. */
export const leftOutReason = (s: DocStatus): string => i18next.t(LEFT_OUT_KEY[s]);

type Options<K extends string> = readonly (readonly [K, string])[];

const ORDER_KEY = {
  natural: "labels.order.natural",
  name: "labels.order.name",
  modified: "labels.order.modified",
  created: "labels.order.created",
  size: "labels.order.size",
  pages: "labels.order.pages",
  manual: "labels.order.manual",
} as const satisfies Record<OrderKey, ParseKeys>;
const ORIGINALS_KEY = { keep: "labels.originals.keep", copy: "labels.originals.copy", move: "labels.originals.move" } as const satisfies Record<OriginalsMode, ParseKeys>;
const LAYOUT_KEY = { flat: "labels.layout.flat", subfolder: "labels.layout.subfolder" } as const satisfies Record<Layout, ParseKeys>;
const CONFLICT_KEY = { rename: "labels.conflict.rename", skip: "labels.conflict.skip", overwrite: "labels.conflict.overwrite" } as const satisfies Record<Conflict, ParseKeys>;

const VERIFY_KEY = { fast: "rules.verify.fast", standard: "rules.verify.standard", full: "rules.verify.full" } as const satisfies Record<VerifyLevel, ParseKeys>;

const build = <K extends string>(keys: Record<K, ParseKeys>): Options<K> => (Object.entries(keys) as [K, ParseKeys][]).map(([k, key]) => [k, i18next.t(key)] as const);

/** Opciones de los desplegables, traducidas en el idioma activo en el momento de pedirlas. */
export const orderOptions = (): Options<OrderKey> => build(ORDER_KEY);
export const originalsOptions = (): Options<OriginalsMode> => build(ORIGINALS_KEY);
export const layoutOptions = (): Options<Layout> => build(LAYOUT_KEY);
export const conflictOptions = (): Options<Conflict> => build(CONFLICT_KEY);
export const verifyOptions = (): Options<VerifyLevel> => build(VERIFY_KEY);

/** Una lista «viva»: cada lectura (map, find, índice…) se arma con el idioma actual, así los módulos que la importan no cambian. */
const live = <K extends string>(make: () => Options<K>): Options<K> => new Proxy([] as unknown as (readonly [K, string])[], { get: (_t, p) => Reflect.get(make(), p) });

/** Opciones de los desplegables del panel de reglas (y los nombres con que un perfil las resume). */
export const ORDER_OPTIONS = live(orderOptions);
export const ORIGINALS_OPTIONS = live(originalsOptions);
export const LAYOUT_OPTIONS = live(layoutOptions);
export const CONFLICT_OPTIONS = live(conflictOptions);
