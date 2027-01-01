use crate::engine::PieceInfo;
use crate::models::{Advanced, DocInfo, DocStatus, Lot, Plan, PlanConfig, PlanStats};
use std::collections::VecDeque;

#[derive(Default)]
struct Acc {
    docs: Vec<usize>,
    pages: u32,
    bytes: u64,
}

impl Acc {
    fn add(&mut self, i: usize, pages: u32, bytes: u64) {
        self.docs.push(i);
        self.pages = self.pages.saturating_add(pages);
        self.bytes = self.bytes.saturating_add(bytes);
    }
}

fn flush(lots: &mut Vec<Lot>, acc: &mut Acc, exceeds: bool) {
    flush_with(lots, acc, exceeds, Vec::new());
}

fn flush_with(lots: &mut Vec<Lot>, acc: &mut Acc, exceeds: bool, advanced: Vec<Advanced>) {
    if acc.docs.is_empty() {
        return;
    }
    let n = lots.len() as u32 + 1;
    lots.push(Lot {
        n,
        docs: std::mem::take(&mut acc.docs),
        pages: acc.pages,
        est_bytes: acc.bytes,
        exceeds,
        advanced,
    });
    acc.pages = 0;
    acc.bytes = 0;
}

/// Páginas EFECTIVAS de un documento planificable (`Ok` y con alguna página que no se omita); `None` = pendiente.
fn plannable(d: &DocInfo) -> Option<u32> {
    match (d.status, d.effective_pages()) {
        (DocStatus::Ok, Some(p)) if p > 0 => Some(p),
        _ => None,
    }
}

/// Un documento cuyas páginas se omiten todas (spec C) no entra a ningún lote: queda como pendiente con la causa «todo en blanco».
pub fn mark_all_blank(docs: &mut [DocInfo]) {
    for d in docs.iter_mut().filter(|d| d.status == DocStatus::Ok && d.piece.is_none() && d.pages.is_some_and(|p| p > 0)) {
        if d.effective_pages() == Some(0) {
            d.status = DocStatus::AllBlank;
        }
    }
}

/// «Excede por peso»: contra el límite completo (spec §4.1) o, si se configuró, contra el reducido
/// por la holgura. Un documento entre ambos no excede, pero igualmente no comparte lote (`overflows`).
fn exceeds_alone(cfg: &PlanConfig, pages: u32, size: u64) -> bool {
    let exceed_bytes = if cfg.exceeds_ignores_slack { cfg.max_bytes } else { cfg.effective_max_bytes() };
    cfg.max_pages.is_some_and(|m| pages > m) || exceed_bytes.is_some_and(|m| size > m)
}

fn overflows(cfg: &PlanConfig, acc: &Acc, pages: u32, size: u64) -> bool {
    cfg.max_pages.is_some_and(|m| acc.pages.checked_add(pages).is_none_or(|t| t > m)) || cfg.effective_max_bytes().is_some_and(|m| acc.bytes.checked_add(size).is_none_or(|t| t > m))
}

/// La regla secuencial de la spec §4.1: si no cabe, se cierra el lote y el documento abre el siguiente.
fn plan_sequential(docs: &[DocInfo], cfg: &PlanConfig) -> (Vec<Lot>, Vec<usize>) {
    let mut lots: Vec<Lot> = Vec::new();
    let mut pending: Vec<usize> = Vec::new();
    let mut acc = Acc::default();

    for (i, d) in docs.iter().enumerate() {
        let Some(pages) = plannable(d) else {
            pending.push(i);
            continue;
        };
        if exceeds_alone(cfg, pages, d.plan_size()) {
            flush(&mut lots, &mut acc, false);
            acc.add(i, pages, d.plan_size());
            flush(&mut lots, &mut acc, true);
            continue;
        }
        if overflows(cfg, &acc, pages, d.plan_size()) {
            flush(&mut lots, &mut acc, false);
        }
        acc.add(i, pages, d.plan_size());
    }
    flush(&mut lots, &mut acc, false);
    (lots, pending)
}

/// Optimizar relleno (spec A §2.2): cuando el documento del frente no cabe, se mira hasta `k` documentos más adelante
/// y se adelanta el PRIMERO que quepa; solo se cierra el lote cuando ninguno cabe. Nunca se adelanta un documento que excede
/// por sí solo. Determinista y O(n·k).
fn plan_lookahead(docs: &[DocInfo], cfg: &PlanConfig, k: usize) -> (Vec<Lot>, Vec<usize>) {
    let mut lots: Vec<Lot> = Vec::new();
    let mut pending: Vec<usize> = Vec::new();
    // Posición original (desde 1) entre los planificables: es la que ve la persona y la que trae el reporte.
    let mut pos_of = vec![0u32; docs.len()];
    let mut queue: VecDeque<usize> = VecDeque::new();
    for (i, d) in docs.iter().enumerate() {
        if plannable(d).is_some() {
            queue.push_back(i);
            pos_of[i] = queue.len() as u32;
        } else {
            pending.push(i);
        }
    }
    let pages_of = |i: usize| plannable(&docs[i]).unwrap_or(0);
    let mut acc = Acc::default();
    let mut advanced: Vec<Advanced> = Vec::new();
    while let Some(&front) = queue.front() {
        let (pages, size) = (pages_of(front), docs[front].plan_size());
        if exceeds_alone(cfg, pages, size) {
            flush_with(&mut lots, &mut acc, false, std::mem::take(&mut advanced));
            queue.pop_front();
            acc.add(front, pages, size);
            flush(&mut lots, &mut acc, true);
            continue;
        }
        if acc.docs.is_empty() || !overflows(cfg, &acc, pages, size) {
            queue.pop_front();
            acc.add(front, pages, size);
            continue;
        }
        // El frente no cabe y el lote ya tiene algo: se busca entre los `k` siguientes el primero que quepa.
        let found = (1..=k.min(queue.len().saturating_sub(1))).find(|&j| {
            let c = queue[j];
            !exceeds_alone(cfg, pages_of(c), docs[c].plan_size()) && !overflows(cfg, &acc, pages_of(c), docs[c].plan_size())
        });
        if let Some(c) = found.and_then(|j| queue.remove(j)) {
            acc.add(c, pages_of(c), docs[c].plan_size());
            advanced.push(Advanced { doc: c, from: pos_of[c] });
            continue;
        }
        flush_with(&mut lots, &mut acc, false, std::mem::take(&mut advanced));
    }
    flush_with(&mut lots, &mut acc, false, std::mem::take(&mut advanced));
    (lots, pending)
}

/// Suma de páginas de los lotes en 64 bits: valores forjados por IPC cerca de `u32::MAX` no desbordan.
fn total_pages(lots: &[Lot]) -> u64 {
    lots.iter().map(|l| u64::from(l.pages)).sum()
}

fn fill_of(lots: &[Lot], max_pages: Option<u32>) -> f64 {
    let pages = total_pages(lots);
    match max_pages {
        Some(m) if !lots.is_empty() => pages as f64 / (lots.len() as f64 * f64::from(m)),
        _ => 0.0,
    }
}

pub fn plan_lots(docs: &[DocInfo], cfg: &PlanConfig) -> Result<Plan, String> {
    cfg.validate()?;
    let (lots, pending) = if cfg.fill_lookahead > 0 { plan_lookahead(docs, cfg, cfg.fill_lookahead as usize) } else { plan_sequential(docs, cfg) };
    let pages = u32::try_from(total_pages(&lots)).unwrap_or(u32::MAX);
    let fill =fill_of(&lots, cfg.max_pages);
    // El aprovechamiento del plan sin optimizar (la mejora que se le muestra a la persona): cuesta O(n) más.
    let fill_before = (cfg.fill_lookahead > 0 && cfg.max_pages.is_some()).then(|| fill_of(&plan_sequential(docs, cfg).0, cfg.max_pages));
    let low = lots
        .iter()
        .filter(|l| !l.exceeds && cfg.max_pages.is_some_and(|m| u64::from(l.pages) * 100 < 60 * u64::from(m)))
        .count() as u32;
    let stats = PlanStats {
        lots: lots.len() as u32,
        pages,
        fill,
        est_bytes: lots.iter().fold(0u64, |t, l| t.saturating_add(l.est_bytes)),
        low,
        exceeds: lots.iter().filter(|l| l.exceeds).count() as u32,
        fill_before,
        advanced: lots.iter().map(|l| l.advanced.len() as u32).sum(),
        est_seconds: crate::merge_time::plan_seconds(&lots),
    };
    Ok(Plan { lots, pending, stats })
}

/// Modo dividir (spec B §2.2): cada documento que excede el límite se sustituye, en su misma posición, por piezas contiguas de
/// páginas equilibradas. Los que caben, los pendientes y los de una sola página no se tocan. Las piezas llevan el `path` del
/// original y su tamaño es una ESTIMACIÓN proporcional (el peso real lo verifica el re-corte tras unir).
pub fn expand_splits(docs: &[DocInfo], cfg: &PlanConfig) -> Vec<DocInfo> {
    let mut out = Vec::with_capacity(docs.len());
    for d in docs {
        match (plannable(d), d.piece) {
            (Some(n), None) if n >= 2 && exceeds_alone(cfg, n, d.plan_size()) => out.extend(split_one(d, n, cfg)),
            _ => out.push(d.clone()),
        }
    }
    out
}

/// Páginas por pieza: el límite de páginas y/o lo que cabe por peso (estimación proporcional con 10 % de margen).
fn pages_per_piece(n: u32, size: u64, cfg: &PlanConfig) -> u32 {
    let by_weight = cfg.effective_max_bytes().filter(|_| size > 0).map(|w| {
        let q = u128::from(n) * u128::from(w) * 9 / (10 * u128::from(size));
        u32::try_from(q).unwrap_or(u32::MAX).max(1)
    });
    let q = match (cfg.max_pages, by_weight) {
        (Some(p), Some(w)) => p.min(w),
        (Some(p), None) => p,
        (None, Some(w)) => w,
        (None, None) => n,
    };
    // Un documento que excede pero cuya estimación cabría entero se parte al menos en dos piezas iguales.
    if q >= n {
        n.div_ceil(2)
    } else {
        q
    }
}

/// Las piezas se reparten sobre las páginas que QUEDAN (spec C: lo omitido se descuenta antes de dividir) pero se expresan con los
/// números de página del archivo; cada pieza lleva solo las omitidas de su tramo, y su `pages` ya cuenta solo las suyas.
fn split_one(d: &DocInfo, n: u32, cfg: &PlanConfig) -> Vec<DocInfo> {
    let size_all = d.plan_size();
    let file_pages = d.pages.unwrap_or(n);
    let kept: Vec<u32> = (1..=file_pages).filter(|p| !d.omit_pages.contains(p)).collect();
    let k = n.div_ceil(pages_per_piece(n, size_all, cfg));
    let (base, extra) = (n / k, n % k);
    let stem = d.name.strip_suffix(".pdf").or_else(|| d.name.strip_suffix(".PDF")).unwrap_or(&d.name);
    let mut next = 0usize;
    (1..=k)
        .map(|i| {
            let pages = base + u32::from(i <= extra);
            let mine = &kept[next..next + pages as usize];
            next += pages as usize;
            let (from, to) = (mine[0], mine[mine.len() - 1]);
            let size = u64::try_from((u128::from(size_all) * u128::from(pages) + u128::from(n) / 2) / u128::from(n)).unwrap_or(u64::MAX);
            DocInfo {
                name: format!("{stem}_parte{i}.pdf"),
                size,
                pages: Some(pages),
                omit_pages: d.omit_pages.iter().copied().filter(|p| (from..=to).contains(p)).collect(),
                piece: Some(PieceInfo { n: i, total: k, from, to, original_pages: file_pages, original_size: d.size }),
                ..d.clone()
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(pages: u32, size: u64) -> DocInfo {
        DocInfo {
            path: format!("d{pages}.pdf"),
            name: format!("d{pages}.pdf"),
            size,
            pages: Some(pages),
            status: DocStatus::Ok,
            modified: 0,
            created: 0,
            read_only: false,
            piece: None,
            omit_pages: Vec::new(),
            features: Default::default(),
        }
    }

    fn cfg(p: u32) -> PlanConfig {
        PlanConfig { max_pages: Some(p), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 }
    }

    fn pages_of(plan: &Plan) -> Vec<u32> {
        plan.lots.iter().map(|l| l.pages).collect()
    }

    #[test]
    fn spec_example_sequence() {
        let docs: Vec<_> = [12, 6, 30, 22, 28, 31].iter().map(|p| doc(*p, 1)).collect();
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(pages_of(&plan), vec![48, 50, 31]);
        assert_eq!(plan.lots[0].docs, vec![0, 1, 2]);
    }

    #[test]
    fn oversized_document_goes_alone_and_is_flagged() {
        let docs = vec![doc(60, 1), doc(10, 1)];
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(pages_of(&plan), vec![60, 10]);
        assert!(plan.lots[0].exceeds);
        assert!(!plan.lots[1].exceeds);
        assert_eq!(plan.stats.exceeds, 1);
    }

    #[test]
    fn oversized_in_the_middle_closes_the_current_lot() {
        let docs = vec![doc(20, 1), doc(70, 1), doc(5, 1)];
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(pages_of(&plan), vec![20, 70, 5]);
    }

    #[test]
    fn a_document_that_does_not_fit_moves_to_the_next_lot() {
        let docs = vec![doc(49, 1), doc(2, 1)];
        assert_eq!(pages_of(&plan_lots(&docs, &cfg(50)).unwrap()), vec![49, 2]);
    }

    #[test]
    fn exact_fill() {
        let docs = vec![doc(25, 1), doc(25, 1), doc(25, 1)];
        assert_eq!(pages_of(&plan_lots(&docs, &cfg(50)).unwrap()), vec![50, 25]);
    }

    #[test]
    fn weight_limit_with_slack() {
        let mb = 1024 * 1024;
        let docs = vec![doc(1, 5 * mb), doc(1, 5 * mb)];
        let no_slack = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 0, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        assert_eq!(pages_of(&plan_lots(&docs, &no_slack).unwrap()), vec![2]);
        let with_slack = PlanConfig { slack_percent: 5, ..no_slack };
        assert_eq!(pages_of(&plan_lots(&docs, &with_slack).unwrap()), vec![1, 1]);
    }

    #[test]
    fn a_document_between_the_slack_limit_and_the_full_limit_only_exceeds_if_configured() {
        let mb = 1024 * 1024;
        // 9,6 MB con W = 10 MB y 5 % de holgura (límite efectivo 9,5 MB).
        let docs = vec![doc(1, 9 * mb + 6 * mb / 10)];
        let spec = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        let plan = plan_lots(&docs, &spec).unwrap();
        assert!(!plan.lots[0].exceeds, "spec §4.1: solo excede si pesa más que W");
        assert_eq!(plan.stats.exceeds, 0);
        let strict = PlanConfig { exceeds_ignores_slack: false, ..spec.clone() };
        assert!(plan_lots(&docs, &strict).unwrap().lots[0].exceeds, "con la opción desactivada excede con la holgura");
        // Por encima de W excede siempre.
        let over = vec![doc(1, 10 * mb + 1)];
        assert!(plan_lots(&over, &spec).unwrap().lots[0].exceeds);
    }

    #[test]
    fn that_document_still_goes_alone_when_it_does_not_exceed() {
        let mb = 1024 * 1024;
        let docs = vec![doc(1, mb), doc(1, 9 * mb + 6 * mb / 10), doc(1, mb)];
        let cfg = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        let plan = plan_lots(&docs, &cfg).unwrap();
        // Con la holgura no cabe junto a ningún otro, pero no se marca «excede».
        assert_eq!(plan.lots.iter().map(|l| (l.docs.clone(), l.exceeds)).collect::<Vec<_>>(), vec![(vec![0], false), (vec![1], false), (vec![2], false)]);
    }

    #[test]
    fn plan_config_defaults_to_the_spec_when_the_field_is_missing() {
        // Ajustes guardados por una versión anterior no traen el campo.
        let cfg: PlanConfig = serde_json::from_str(r#"{"maxPages":50,"maxBytes":null,"slackPercent":5}"#).unwrap();
        assert!(cfg.exceeds_ignores_slack);
    }

    #[test]
    fn non_ok_documents_are_pending_and_excluded() {
        let mut locked = doc(10, 1);
        locked.status = DocStatus::NeedsPassword;
        locked.pages = None;
        let docs = vec![doc(10, 1), locked, doc(10, 1)];
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(plan.pending, vec![1]);
        assert_eq!(plan.lots[0].docs, vec![0, 2]);
    }

    #[test]
    fn requires_at_least_one_limit() {
        let none = PlanConfig { max_pages: None, max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        assert!(plan_lots(&[doc(1, 1)], &none).is_err());
    }

    #[test]
    fn absurd_limits_are_rejected_instead_of_overflowing() {
        // Con u32::MAX, `acc.pages + pages` y `pages * 100` desbordan (pánico en debug, envuelve en release).
        let docs = [doc(4_000_000_000, 1), doc(500_000_000, 1)];
        let huge_pages = PlanConfig { max_pages: Some(u32::MAX), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        assert!(plan_lots(&docs, &huge_pages).is_err());
        let huge_bytes = PlanConfig { max_pages: None, max_bytes: Some(u64::MAX), slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        assert!(plan_lots(&docs, &huge_bytes).is_err());
        // Límites grandes pero razonables siguen funcionando.
        let big = PlanConfig { max_pages: Some(1_000_000), max_bytes: Some(1 << 40), slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };
        assert!(plan_lots(&[doc(10, 1)], &big).is_ok());
    }

    #[test]
    fn stats_carry_the_estimated_merge_time_of_the_lots() {
        let docs: Vec<_> = (0..30).map(|i| doc(40 + i, 2_000_000)).collect();
        let plan = plan_lots(&docs, &cfg(150)).unwrap();
        assert_eq!(plan.stats.est_seconds, crate::merge_time::plan_seconds(&plan.lots));
        assert!(plan.stats.est_seconds >= 1);
        let json = serde_json::to_value(&plan.stats).unwrap();
        assert_eq!(json["estSeconds"], plan.stats.est_seconds);
        // Un plan guardado antes de existir el campo se lee con 0.
        let old: PlanStats = serde_json::from_str(r#"{"lots":1,"pages":3,"fill":0.0,"estBytes":1,"low":0,"exceeds":0}"#).unwrap();
        assert_eq!(old.est_seconds, 0);
    }

    #[test]
    fn stats_report_fill_and_low_lots() {
        let docs: Vec<_> = [50, 20].iter().map(|p| doc(*p, 1)).collect();
        let s = plan_lots(&docs, &cfg(50)).unwrap().stats;
        assert_eq!((s.lots, s.pages, s.low), (2, 70, 1));
        assert!((s.fill - 0.7).abs() < 1e-9);
    }

    #[test]
    fn property_order_preserved_nothing_split_limits_respected() {
        let mut seed: u64 = 42;
        let mut next = move || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as u32
        };
        for _ in 0..50 {
            let n = 1 + next() % 200;
            let docs: Vec<_> = (0..n).map(|_| doc(1 + next() % 80, 1)).collect();
            let c = cfg(50);
            let plan = plan_lots(&docs, &c).unwrap();
            let flat: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).collect();
            assert_eq!(flat, (0..docs.len()).collect::<Vec<_>>(), "orden y cobertura");
            for l in &plan.lots {
                let sum: u32 = l.docs.iter().map(|i| docs[*i].pages.unwrap()).sum();
                assert_eq!(sum, l.pages);
                if l.exceeds {
                    assert_eq!(l.docs.len(), 1);
                } else {
                    assert!(l.pages <= 50);
                }
            }
        }
    }

    /// Cota generosa y deliberada (no un benchmark fino): el plan es lineal y 1000 documentos tardan microsegundos en una máquina
    /// normal; 20 ms deja un margen enorme incluso en compilación de depuración y con la CPU ocupada, y aun así detectaría un
    /// algoritmo cuadrático (1000² = 1 000 000 pasos con asignaciones sí lo superaría).
    #[test]
    fn planning_a_thousand_documents_takes_under_twenty_milliseconds() {
        let docs: Vec<_> = (0..1000u32).map(|i| doc(1 + i % 40, 1_000 + u64::from(i))).collect();
        let config = cfg(150);
        let best = (0..5)
            .map(|_| {
                let t = std::time::Instant::now();
                let plan = plan_lots(&docs, &config).unwrap();
                assert!(plan.lots.len() > 1 && plan.pending.is_empty());
                t.elapsed()
            })
            .min()
            .unwrap();
        assert!(best < std::time::Duration::from_millis(20), "tardó {best:?}");
    }

    fn rng(seed: u64) -> impl FnMut() -> u32 {
        let mut seed = seed;
        move || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as u32
        }
    }

    fn with_lookahead(p: u32, k: u32) -> PlanConfig {
        PlanConfig { fill_lookahead: k, ..cfg(p) }
    }

    #[test]
    fn lookahead_fills_the_gap_with_the_first_document_that_fits() {
        // Spec A criterio 2: P = 50 y páginas [30, 30, 15, 20].
        let docs: Vec<_> = [30, 30, 15, 20].iter().map(|p| doc(*p, 1)).collect();
        let seq = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(seq.lots.iter().map(|l| l.docs.clone()).collect::<Vec<_>>(), vec![vec![0], vec![1, 2], vec![3]]);
        assert!(seq.stats.fill_before.is_none() && seq.stats.advanced == 0);
        let opt = plan_lots(&docs, &with_lookahead(50, 5)).unwrap();
        assert_eq!(opt.lots.iter().map(|l| l.docs.clone()).collect::<Vec<_>>(), vec![vec![0, 2], vec![1, 3]]);
        assert_eq!(pages_of(&opt), vec![45, 50]);
        assert_eq!(opt.lots[0].advanced, vec![Advanced { doc: 2, from: 3 }]);
        assert!(opt.lots[1].advanced.is_empty());
        assert_eq!(opt.stats.advanced, 1);
        assert!((opt.stats.fill - 0.95).abs() < 1e-9);
        assert!((opt.stats.fill_before.unwrap() - 95.0 / 150.0).abs() < 1e-9);
    }

    #[test]
    fn lookahead_only_looks_k_documents_ahead() {
        let docs: Vec<_> = [30, 30, 40, 40, 15].iter().map(|p| doc(*p, 1)).collect();
        // El 15 está a 3 posiciones del segundo 30: con k = 2 el primer lote no lo alcanza (lo toma el segundo, a 2); con k = 3 sí.
        assert_eq!(pages_of(&plan_lots(&docs, &with_lookahead(50, 2)).unwrap()), vec![30, 45, 40, 40]);
        let k3 = plan_lots(&docs, &with_lookahead(50, 3)).unwrap();
        assert_eq!(k3.lots[0].docs, vec![0, 4]);
    }

    #[test]
    fn exceeding_documents_are_never_pulled_forward() {
        let docs: Vec<_> = [30, 30, 80, 15].iter().map(|p| doc(*p, 1)).collect();
        let plan = plan_lots(&docs, &with_lookahead(50, 5)).unwrap();
        // El 80 excede: se salta como candidato (el 15 sí se adelanta) y va solo, en su lugar.
        assert_eq!(plan.lots.iter().map(|l| (l.docs.clone(), l.exceeds)).collect::<Vec<_>>(), vec![(vec![0, 3], false), (vec![1], false), (vec![2], true)]);
    }

    #[test]
    fn lookahead_ignores_pending_documents_and_counts_positions_without_them() {
        let mut locked = doc(10, 1);
        locked.status = DocStatus::NeedsPassword;
        locked.pages = None;
        let docs = vec![doc(30, 1), locked, doc(30, 1), doc(15, 1)];
        let plan = plan_lots(&docs, &with_lookahead(50, 5)).unwrap();
        assert_eq!(plan.pending, vec![1]);
        assert_eq!(plan.lots[0].docs, vec![0, 3]);
        // Posición original entre los planificables (sin el pendiente): 3.
        assert_eq!(plan.lots[0].advanced, vec![Advanced { doc: 3, from: 3 }]);
    }

    #[test]
    fn lookahead_works_with_the_weight_limit_too() {
        let mb = 1024 * 1024;
        let docs = vec![doc(1, 6 * mb), doc(1, 6 * mb), doc(1, 3 * mb)];
        let c = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 0, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 3 };
        let plan = plan_lots(&docs, &c).unwrap();
        assert_eq!(plan.lots.iter().map(|l| l.docs.clone()).collect::<Vec<_>>(), vec![vec![0, 2], vec![1]]);
        assert!(plan.stats.fill_before.is_none(), "sin límite de páginas no hay aprovechamiento que comparar");
    }

    #[test]
    fn lookahead_zero_equals_sequential() {
        let mut next = rng(7);
        for _ in 0..200 {
            let n = 1 + next() % 60;
            let docs: Vec<_> = (0..n).map(|_| doc(1 + next() % 70, 1)).collect();
            let a = plan_lots(&docs, &cfg(50)).unwrap();
            let b = plan_lots(&docs, &PlanConfig { fill_lookahead: 0, ..cfg(50) }).unwrap();
            assert_eq!(a, b);
            assert!(a.lots.iter().all(|l| l.advanced.is_empty()));
        }
    }

    #[test]
    fn lookahead_properties_hold_for_random_inputs() {
        let mut next = rng(99);
        for _ in 0..200 {
            let n = 1 + next() % 80;
            let k = 1 + next() % 20;
            let docs: Vec<_> = (0..n).map(|_| doc(1 + next() % 70, 1)).collect();
            let plan = plan_lots(&docs, &with_lookahead(50, k)).unwrap();
            let base = plan_lots(&docs, &cfg(50)).unwrap();
            // Cada documento aparece exactamente una vez.
            let mut seen: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).collect();
            seen.sort_unstable();
            assert_eq!(seen, (0..docs.len()).collect::<Vec<_>>());
            for l in &plan.lots {
                let sum: u32 = l.docs.iter().map(|i| docs[*i].pages.unwrap()).sum();
                assert_eq!(sum, l.pages);
                assert!(l.exceeds && l.docs.len() == 1 || l.pages <= 50);
                for a in &l.advanced {
                    assert!(l.docs.contains(&a.doc) && !l.exceeds);
                    assert_eq!(a.from as usize, a.doc + 1);
                }
            }
            // Los que NO se adelantan conservan su orden relativo.
            let adv: std::collections::HashSet<usize> = plan.lots.iter().flat_map(|l| l.advanced.iter().map(|a| a.doc)).collect();
            let order: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).collect();
            let flat: Vec<usize> = order.iter().copied().filter(|i| !adv.contains(i)).collect();
            assert!(flat.windows(2).all(|w| w[0] < w[1]), "orden relativo: {flat:?}");
            // Un adelantado se saltó a lo sumo `k` documentos que no se adelantaron.
            for a in plan.lots.iter().flat_map(|l| l.advanced.iter()) {
                let at = order.iter().position(|d| *d == a.doc).unwrap();
                let behind = (0..a.doc).filter(|j| !adv.contains(j) && order.iter().position(|d| d == j).unwrap() > at).count();
                assert!((1..=k as usize).contains(&behind), "k = {k}, se saltó {behind}");
            }
            // Optimizar nunca empeora el aprovechamiento ni el número de lotes.
            assert!(plan.stats.fill + 1e-9 >= base.stats.fill, "{} < {}", plan.stats.fill, base.stats.fill);
            assert!(plan.lots.len() <= base.lots.len());
            assert_eq!(plan.stats.fill_before.map(|f| (f * 1e9).round()), Some((base.stats.fill * 1e9).round()));
        }
    }

    #[test]
    fn validate_rejects_lookahead_over_twenty() {
        assert!(plan_lots(&[doc(1, 1)], &with_lookahead(50, 20)).is_ok());
        assert!(plan_lots(&[doc(1, 1)], &with_lookahead(50, 21)).is_err());
    }

    #[test]
    fn a_plan_config_without_the_new_fields_deserializes_with_both_modes_off() {
        let c: PlanConfig = serde_json::from_str(r#"{"maxPages":50,"maxBytes":null,"slackPercent":5}"#).unwrap();
        assert!(!c.split_oversized && c.fill_lookahead == 0);
        let lot: Lot = serde_json::from_str(r#"{"n":1,"docs":[0],"pages":3,"estBytes":1,"exceeds":false}"#).unwrap();
        assert!(lot.advanced.is_empty());
    }

    #[test]
    fn lookahead_planning_a_thousand_documents_with_k_twenty_is_fast() {
        let docs: Vec<_> = (0..1000u32).map(|i| doc(1 + (i * 7) % 45, 1_000 + u64::from(i))).collect();
        let config = with_lookahead(150, 20);
        let best = (0..5)
            .map(|_| {
                let t = std::time::Instant::now();
                let plan = plan_lots(&docs, &config).unwrap();
                assert!(plan.lots.len() > 1 && plan.pending.is_empty());
                t.elapsed()
            })
            .min()
            .unwrap();
        assert!(best < std::time::Duration::from_millis(20), "tardó {best:?}");
    }

    fn split_cfg(p: Option<u32>, w: Option<u64>) -> PlanConfig {
        PlanConfig { max_pages: p, max_bytes: w, slack_percent: 0, exceeds_ignores_slack: true, split_oversized: true, fill_lookahead: 0 }
    }

    fn named(name: &str, pages: u32, size: u64) -> DocInfo {
        DocInfo { name: name.into(), path: format!("C:/x/{name}"), ..doc(pages, size) }
    }

    #[test]
    fn a_120_page_document_with_a_50_page_limit_splits_into_three_pieces_of_40() {
        let docs = vec![named("informe.pdf", 120, 1200)];
        let out = expand_splits(&docs, &split_cfg(Some(50), None));
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).collect::<Vec<_>>(), vec![40, 40, 40]);
        assert_eq!(out.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), vec!["informe_parte1.pdf", "informe_parte2.pdf", "informe_parte3.pdf"]);
        assert!(out.iter().all(|d| d.path == "C:/x/informe.pdf" && d.status == DocStatus::Ok));
        let ranges: Vec<(u32, u32)> = out.iter().map(|d| (d.piece.unwrap().from, d.piece.unwrap().to)).collect();
        assert_eq!(ranges, vec![(1, 40), (41, 80), (81, 120)]);
        assert!(out.iter().all(|d| d.piece.unwrap().total == 3 && d.piece.unwrap().original_pages == 120 && d.size == 400));
    }

    #[test]
    fn pieces_are_balanced_so_none_is_left_with_a_single_page() {
        let out = expand_splits(&[named("a.pdf", 101, 101)], &split_cfg(Some(50), None));
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).collect::<Vec<_>>(), vec![34, 34, 33]);
    }

    #[test]
    fn documents_that_fit_pending_and_single_page_ones_are_left_alone() {
        let mut locked = named("c.pdf", 10, 1);
        locked.status = DocStatus::NeedsPassword;
        locked.pages = None;
        let mb = 1024 * 1024;
        let docs = vec![named("a.pdf", 50, 1), named("one.pdf", 1, 20 * mb), locked, named("b.pdf", 51, 1)];
        let c = PlanConfig { max_bytes: Some(10 * mb), ..split_cfg(Some(50), None) };
        let out = expand_splits(&docs, &c);
        assert_eq!(out[0], docs[0]);
        assert_eq!(out[1], docs[1], "una sola página no se puede dividir");
        assert_eq!(out[2], docs[2]);
        assert_eq!(out.len(), 3 + 2);
        assert_eq!(out[3].name, "b_parte1.pdf");
        // La de una página sigue marcada como «excede» por el plan.
        assert!(plan_lots(&out, &c).unwrap().lots.iter().any(|l| l.exceeds && l.docs == vec![1]));
    }

    #[test]
    fn a_document_that_exceeds_only_by_weight_is_split_by_a_proportional_estimate() {
        let mb = 1024 * 1024;
        // 100 páginas de 30 MB con W = 10 MB: q = floor(100 * 10 * 0,9 / 30) = 30 → 4 piezas de 25.
        let out = expand_splits(&[named("big.pdf", 100, 30 * mb)], &split_cfg(None, Some(10 * mb)));
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).collect::<Vec<_>>(), vec![25, 25, 25, 25]);
        assert!(out.iter().all(|d| d.size == 30 * mb / 4));
        // Con holgura la estimación usa el límite efectivo.
        let slack = PlanConfig { slack_percent: 50, ..split_cfg(None, Some(10 * mb)) };
        let out = expand_splits(&[named("big.pdf", 100, 30 * mb)], &slack);
        assert!(out.len() > 4);
    }

    #[test]
    fn a_document_barely_over_the_weight_limit_still_splits_into_at_least_two_pieces() {
        let mb = 1024 * 1024;
        let out = expand_splits(&[named("d.pdf", 10, 10 * mb + 1)], &split_cfg(None, Some(10 * mb)));
        assert!(out.len() >= 2, "{out:?}");
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).sum::<u32>(), 10);
    }

    #[test]
    fn splitting_is_idempotent_and_the_limits_are_checked_after_the_split() {
        let c = split_cfg(Some(50), None);
        let once = expand_splits(&[named("a.pdf", 120, 1)], &c);
        assert_eq!(expand_splits(&once, &c), once);
        let plan = plan_lots(&once, &c).unwrap();
        assert_eq!(plan.stats.exceeds, 0);
    }

    #[test]
    fn the_last_piece_can_share_a_lot_with_the_next_documents() {
        let c = split_cfg(Some(50), None);
        let out = expand_splits(&[named("a.pdf", 102, 1), named("b.pdf", 15, 1)], &c);
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).collect::<Vec<_>>(), vec![34, 34, 34, 15]);
        let plan = plan_lots(&out, &c).unwrap();
        assert_eq!(plan.lots.iter().map(|l| l.docs.clone()).collect::<Vec<_>>(), vec![vec![0], vec![1], vec![2, 3]]);
    }

    #[test]
    fn split_properties_hold_for_random_documents() {
        let mut next = rng(5);
        for _ in 0..200 {
            let n = 1 + next() % 40;
            let docs: Vec<_> = (0..n).map(|i| named(&format!("d{i}.pdf"), 1 + next() % 400, 1_000 + u64::from(next() % 100_000))).collect();
            let p = 1 + next() % 60;
            let c = split_cfg(Some(p), None);
            let out = expand_splits(&docs, &c);
            for d in &docs {
                let mine: Vec<&DocInfo> = out.iter().filter(|o| o.path == d.path).collect();
                let total: u32 = mine.iter().map(|o| o.pages.unwrap()).sum();
                assert_eq!(total, d.pages.unwrap(), "suma de páginas");
                if d.pages.unwrap() > p && d.pages.unwrap() >= 2 {
                    assert!(mine.iter().all(|o| o.pages.unwrap() <= p), "ninguna pieza pasa de P");
                    let mut next_from = 1;
                    for o in &mine {
                        let pc = o.piece.unwrap();
                        assert_eq!(pc.from, next_from, "contiguas y sin huecos");
                        assert_eq!(pc.to - pc.from + 1, o.pages.unwrap());
                        next_from = pc.to + 1;
                    }
                    assert_eq!(next_from - 1, d.pages.unwrap());
                } else {
                    assert_eq!(mine.len(), 1);
                    assert!(mine[0].piece.is_none());
                }
            }
            // Las piezas de un documento son contiguas en la lista y siguen el orden de los originales.
            let order: Vec<&str> = out.iter().map(|o| o.path.as_str()).collect();
            let mut dedup = order.clone();
            dedup.dedup();
            assert_eq!(dedup, docs.iter().map(|d| d.path.as_str()).collect::<Vec<_>>());
        }
    }

    #[test]
    fn expanding_and_planning_a_thousand_documents_with_a_hundred_split_in_five_takes_under_twenty_milliseconds() {
        let docs: Vec<_> = (0..1000u32).map(|i| named(&format!("d{i}.pdf"), if i % 10 == 0 { 250 } else { 1 + i % 40 }, 1_000)).collect();
        let c = split_cfg(Some(50), None);
        let best = (0..5)
            .map(|_| {
                let t = std::time::Instant::now();
                let out = expand_splits(&docs, &c);
                let plan = plan_lots(&out, &c).unwrap();
                assert_eq!(out.len(), 900 + 100 * 5);
                assert_eq!(plan.stats.exceeds, 0);
                t.elapsed()
            })
            .min()
            .unwrap();
        assert!(best < std::time::Duration::from_millis(20), "tardó {best:?}");
    }

    fn omitting(mut d: DocInfo, omit: &[u32]) -> DocInfo {
        d.omit_pages = omit.to_vec();
        d
    }

    #[test]
    fn omitted_pages_are_not_counted_in_the_lot_pages_or_in_the_estimated_weight() {
        let docs = vec![omitting(doc(10, 1000), &[2, 5]), doc(40, 4000)];
        assert_eq!(docs[0].effective_pages(), Some(8));
        assert_eq!(docs[0].plan_size(), 800);
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(pages_of(&plan), vec![48], "8 + 40 caben en un lote de 50; sin omitir serían 2");
        assert_eq!(plan.lots[0].est_bytes, 4800);
    }

    #[test]
    fn a_document_whose_pages_are_all_omitted_becomes_pending_as_all_blank() {
        let mut docs = vec![doc(3, 30), omitting(doc(2, 20), &[1, 2])];
        mark_all_blank(&mut docs);
        assert_eq!(docs[1].status, DocStatus::AllBlank);
        assert_eq!(docs[0].status, DocStatus::Ok);
        let plan = plan_lots(&docs, &cfg(50)).unwrap();
        assert_eq!(plan.pending, vec![1]);
        assert_eq!(plan.lots[0].docs, vec![0]);
    }

    #[test]
    fn omissions_outside_the_document_or_repeated_do_not_change_the_count() {
        assert_eq!(omitting(doc(5, 1), &[9, 9, 0]).effective_pages(), Some(5));
        assert_eq!(omitting(doc(5, 1), &[2, 2, 3]).effective_pages(), Some(3));
        let mut locked = doc(5, 1);
        locked.pages = None;
        assert_eq!(locked.effective_pages(), None);
    }

    #[test]
    fn splitting_happens_over_the_remaining_pages_and_pieces_use_the_file_page_numbers() {
        // 120 páginas, se omiten la 2, la 45 y la 46: quedan 117 y con límite 50 son 3 piezas de 39.
        let d = omitting(named("informe.pdf", 120, 1200), &[2, 45, 46]);
        let out = expand_splits(&[d], &split_cfg(Some(50), None));
        assert_eq!(out.iter().map(|d| d.pages.unwrap()).collect::<Vec<_>>(), vec![39, 39, 39]);
        let spans: Vec<(u32, u32)> = out.iter().map(|d| (d.piece.unwrap().from, d.piece.unwrap().to)).collect();
        // Pieza 1: las páginas 1 y 3–40 (39 restantes; la 2 es suya y se omite); pieza 2: 41–44 y 47–81 (la 45 y la 46 se omiten).
        assert_eq!(spans, vec![(1, 40), (41, 81), (82, 120)]);
        assert_eq!(out[0].omit_pages, vec![2]);
        assert_eq!(out[1].omit_pages, vec![45, 46]);
        assert!(out[2].omit_pages.is_empty());
        assert!(out.iter().all(|d| d.piece.unwrap().original_pages == 120 && d.piece.unwrap().original_size == 1200));
        // El peso de cada pieza se estima sobre las páginas que quedan (117), no sobre las 120.
        assert!(out.iter().all(|d| d.size == 1170 * 39 / 117));
        // Las piezas ya traen sus páginas efectivas y no se restan otra vez.
        assert_eq!(out.iter().map(|d| d.effective_pages().unwrap()).sum::<u32>(), 117);
    }

    #[test]
    fn omitting_pages_can_make_a_document_stop_exceeding_the_limit() {
        let d = omitting(named("informe.pdf", 52, 520), &[1, 2, 3]);
        let out = expand_splits(&[d], &split_cfg(Some(50), None));
        assert_eq!(out.len(), 1, "49 páginas efectivas caben: no se divide");
        assert!(out[0].piece.is_none());
    }
}
