import type { DocInfo, Lot, OrderKey, Plan, PlanConfig } from "./types";

// Planificador y orden del modo demostración (espejo simplificado de plan.rs y order.rs).
/** Orden «natural»: bloques de dígitos como números, sin distinguir mayúsculas. */
export function naturalCmp(a: string, b: string): number {
  const ax = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const bx = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ax.length, bx.length); i++) {
    const x = ax[i];
    const y = bx[i];
    if (x === y) continue;
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
    } else return x < y ? -1 : 1;
  }
  return ax.length - bx.length;
}

export function sortDocs(docs: DocInfo[], order: OrderKey, descending: boolean): DocInfo[] {
  const copy = [...docs];
  const cmp: Record<OrderKey, (a: DocInfo, b: DocInfo) => number> = {
    natural: (a, b) => naturalCmp(a.name, b.name),
    name: (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    modified: (a, b) => a.modified - b.modified,
    created: (a, b) => (a.created ?? 0) - (b.created ?? 0),
    size: (a, b) => a.size - b.size,
    pages: (a, b) => (a.pages ?? 0) - (b.pages ?? 0),
    manual: () => 0,
  };
  copy.sort((a, b) => (descending && order !== "manual" ? -cmp[order](a, b) : cmp[order](a, b)));
  return copy;
}

/** Planificador simple, espejo del de Rust (src-tauri/src/plan.rs): respeta páginas, peso con holgura y «excede». */
export function planDemo(docs: DocInfo[], cfg: PlanConfig): Plan {
  const maxBytes = cfg.maxBytes == null ? null : Math.floor((cfg.maxBytes * (100 - cfg.slackPercent)) / 100);
  const exceedBytes = cfg.exceedsIgnoresSlack ? cfg.maxBytes : maxBytes;
  const lots: Lot[] = [];
  const pending: number[] = [];
  let acc = { docs: [] as number[], pages: 0, bytes: 0 };
  const flush = (exceeds: boolean) => {
    if (acc.docs.length === 0) return;
    lots.push({ n: lots.length + 1, docs: acc.docs, pages: acc.pages, estBytes: acc.bytes, exceeds });
    acc = { docs: [], pages: 0, bytes: 0 };
  };
  docs.forEach((d, i) => {
    const pages = d.pages ?? 0;
    if (d.status !== "ok" || pages <= 0) {
      pending.push(i);
      return;
    }
    const tooBig = (cfg.maxPages != null && pages > cfg.maxPages) || (exceedBytes != null && d.size > exceedBytes);
    if (tooBig) {
      flush(false);
      acc = { docs: [i], pages, bytes: d.size };
      flush(true);
      return;
    }
    if ((cfg.maxPages != null && acc.pages + pages > cfg.maxPages) || (maxBytes != null && acc.bytes + d.size > maxBytes)) flush(false);
    acc.docs.push(i);
    acc.pages += pages;
    acc.bytes += d.size;
  });
  flush(false);
  const pages = lots.reduce((s, l) => s + l.pages, 0);
  const fill = cfg.maxPages != null && lots.length ? pages / (lots.length * cfg.maxPages) : 0;
  const low = lots.filter((l) => !l.exceeds && cfg.maxPages != null && l.pages * 100 < 60 * cfg.maxPages).length;
  return {
    lots,
    pending,
    stats: { lots: lots.length, pages, fill, estBytes: lots.reduce((s, l) => s + l.estBytes, 0), low, exceeds: lots.filter((l) => l.exceeds).length },
  };
}

/** Generador pseudoaleatorio determinista (para que la demostración sea siempre igual). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
