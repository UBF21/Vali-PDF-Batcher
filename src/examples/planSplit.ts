// Port de `expand_splits` / `split_one` / `pages_per_piece` de `plan.rs` (modo dividir, spec B §2.2). Sin React.
import { effectiveMaxBytes, exceedsAlone, plannable, type PlanConfig, type PlanDoc } from "./planTypes";

const U32_MAX = 4_294_967_295;

/** Páginas por pieza: el límite de páginas y/o lo que cabe por peso (estimación proporcional con 10 % de margen). */
function pagesPerPiece(n: number, size: number, cfg: PlanConfig): number {
  const eff = effectiveMaxBytes(cfg);
  const byWeight = eff !== null && size > 0 ? Math.max(Math.min(Number((BigInt(n) * BigInt(eff) * 9n) / (10n * BigInt(size))), U32_MAX), 1) : null;
  const q = cfg.maxPages !== null && byWeight !== null ? Math.min(cfg.maxPages, byWeight) : (cfg.maxPages ?? byWeight ?? n);
  // Un documento que excede pero cuya estimación cabría entero se parte al menos en dos piezas iguales.
  return q >= n ? Math.ceil(n / 2) : q;
}

function pieceName(name: string, i: number): string {
  const stem = name.replace(/\.pdf$/i, "");
  return `${stem}_parte${i}${stem === name ? "" : ".pdf"}`;
}

/** Peso de una pieza: `(size × páginas + n/2) / n`, redondeo al más cercano como el motor. */
function pieceSize(size: number, pages: number, n: number): number {
  return Number((BigInt(size) * BigInt(pages) + BigInt(Math.floor(n / 2))) / BigInt(n));
}

/** Parte un documento en piezas contiguas de páginas equilibradas; el peso de cada una es una estimación proporcional. */
function splitOne(d: PlanDoc, src: number, cfg: PlanConfig): PlanDoc[] {
  const n = d.pages;
  const k = Math.ceil(n / pagesPerPiece(n, d.size, cfg));
  const [base, extra] = [Math.floor(n / k), n % k];
  const out: PlanDoc[] = [];
  let next = 0;
  for (let i = 1; i <= k; i++) {
    const pages = base + (i <= extra ? 1 : 0);
    const piece = { n: i, total: k, from: next + 1, to: next + pages, originalPages: n, originalSize: d.size };
    out.push({ name: pieceName(d.name, i), pages, size: pieceSize(d.size, pages, n), src, piece });
    next += pages;
  }
  return out;
}

/** Cada documento que excede se sustituye, en su posición, por piezas de páginas equilibradas; el resto no se toca. */
export function expandSplits(docs: PlanDoc[], cfg: PlanConfig): PlanDoc[] {
  return docs.flatMap((d, i) => {
    const src = d.src ?? i;
    const n = plannable(d);
    if (n !== null && n >= 2 && d.piece === undefined && exceedsAlone(cfg, n, d.size)) return splitOne(d, src, cfg);
    return [{ ...d, src }];
  });
}
