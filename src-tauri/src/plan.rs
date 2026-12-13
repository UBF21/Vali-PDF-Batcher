use crate::models::{DocInfo, DocStatus, Lot, Plan, PlanConfig, PlanStats};

#[derive(Default)]
struct Acc {
    docs: Vec<usize>,
    pages: u32,
    bytes: u64,
}

impl Acc {
    fn add(&mut self, i: usize, pages: u32, bytes: u64) {
        self.docs.push(i);
        self.pages += pages;
        self.bytes += bytes;
    }
}

fn flush(lots: &mut Vec<Lot>, acc: &mut Acc, exceeds: bool) {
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
    });
    acc.pages = 0;
    acc.bytes = 0;
}

pub fn plan_lots(docs: &[DocInfo], cfg: &PlanConfig) -> Result<Plan, String> {
    cfg.validate()?;
    let max_bytes = cfg.effective_max_bytes();
    let mut lots: Vec<Lot> = Vec::new();
    let mut pending: Vec<usize> = Vec::new();
    let mut acc = Acc::default();

    for (i, d) in docs.iter().enumerate() {
        let pages = match (d.status, d.pages) {
            (DocStatus::Ok, Some(p)) if p > 0 => p,
            _ => {
                pending.push(i);
                continue;
            }
        };
        // «Excede por peso»: contra el límite completo (spec §4.1) o, si se configuró, contra el reducido
        // por la holgura. Un documento entre ambos no excede, pero igualmente no comparte lote (abajo).
        let exceed_bytes = if cfg.exceeds_ignores_slack { cfg.max_bytes } else { max_bytes };
        let too_big = cfg.max_pages.is_some_and(|m| pages > m) || exceed_bytes.is_some_and(|m| d.size > m);
        if too_big {
            flush(&mut lots, &mut acc, false);
            acc.add(i, pages, d.size);
            flush(&mut lots, &mut acc, true);
            continue;
        }
        let overflow = cfg.max_pages.is_some_and(|m| acc.pages + pages > m)
            || max_bytes.is_some_and(|m| acc.bytes + d.size > m);
        if overflow {
            flush(&mut lots, &mut acc, false);
        }
        acc.add(i, pages, d.size);
    }
    flush(&mut lots, &mut acc, false);

    let pages: u32 = lots.iter().map(|l| l.pages).sum();
    let fill = match cfg.max_pages {
        Some(m) if !lots.is_empty() => f64::from(pages) / (lots.len() as f64 * f64::from(m)),
        _ => 0.0,
    };
    let low = lots
        .iter()
        .filter(|l| !l.exceeds && cfg.max_pages.is_some_and(|m| l.pages * 100 < 60 * m))
        .count() as u32;
    let stats = PlanStats {
        lots: lots.len() as u32,
        pages,
        fill,
        est_bytes: lots.iter().map(|l| l.est_bytes).sum(),
        low,
        exceeds: lots.iter().filter(|l| l.exceeds).count() as u32,
    };
    Ok(Plan { lots, pending, stats })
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
        }
    }

    fn cfg(p: u32) -> PlanConfig {
        PlanConfig { max_pages: Some(p), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true }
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
        let no_slack = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 0, exceeds_ignores_slack: true };
        assert_eq!(pages_of(&plan_lots(&docs, &no_slack).unwrap()), vec![2]);
        let with_slack = PlanConfig { slack_percent: 5, ..no_slack };
        assert_eq!(pages_of(&plan_lots(&docs, &with_slack).unwrap()), vec![1, 1]);
    }

    #[test]
    fn a_document_between_the_slack_limit_and_the_full_limit_only_exceeds_if_configured() {
        let mb = 1024 * 1024;
        // 9,6 MB con W = 10 MB y 5 % de holgura (límite efectivo 9,5 MB).
        let docs = vec![doc(1, 9 * mb + 6 * mb / 10)];
        let spec = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 5, exceeds_ignores_slack: true };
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
        let cfg = PlanConfig { max_pages: None, max_bytes: Some(10 * mb), slack_percent: 5, exceeds_ignores_slack: true };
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
        let none = PlanConfig { max_pages: None, max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true };
        assert!(plan_lots(&[doc(1, 1)], &none).is_err());
    }

    #[test]
    fn absurd_limits_are_rejected_instead_of_overflowing() {
        // Con u32::MAX, `acc.pages + pages` y `pages * 100` desbordan (pánico en debug, envuelve en release).
        let docs = [doc(4_000_000_000, 1), doc(500_000_000, 1)];
        let huge_pages = PlanConfig { max_pages: Some(u32::MAX), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true };
        assert!(plan_lots(&docs, &huge_pages).is_err());
        let huge_bytes = PlanConfig { max_pages: None, max_bytes: Some(u64::MAX), slack_percent: 5, exceeds_ignores_slack: true };
        assert!(plan_lots(&docs, &huge_bytes).is_err());
        // Límites grandes pero razonables siguen funcionando.
        let big = PlanConfig { max_pages: Some(1_000_000), max_bytes: Some(1 << 40), slack_percent: 5, exceeds_ignores_slack: true };
        assert!(plan_lots(&[doc(10, 1)], &big).is_ok());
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
}
