//! Limitador de eventos de progreso (spec §12.5): como mucho 30 por segundo hacia la interfaz.

use std::time::{Duration, Instant};

/// Eventos máximos por segundo que se envían a la interfaz.
pub const MAX_EVENTS_PER_SECOND: u32 = 30;

/// Deja pasar un evento si ya pasó el intervalo mínimo desde el último que pasó, o si es «importante» (el último de la
/// serie, un cambio de fase o de lote): esos nunca se pierden, así la interfaz siempre termina en el estado correcto.
#[derive(Debug)]
pub struct Throttle {
    min: Duration,
    last: Option<Instant>,
}

impl Throttle {
    pub fn new(per_second: u32) -> Self {
        Self { min: Duration::from_secs(1) / per_second.max(1), last: None }
    }

    /// Estándar de la app: 30 por segundo.
    pub fn standard() -> Self {
        Self::new(MAX_EVENTS_PER_SECOND)
    }

    /// ¿Se emite el evento de este instante? `important` lo deja pasar siempre (y cuenta como el último emitido).
    pub fn allow(&mut self, now: Instant, important: bool) -> bool {
        let due = self.last.is_none_or(|t| now.saturating_duration_since(t) >= self.min);
        if due || important {
            self.last = Some(now);
            true
        } else {
            false
        }
    }
}

/// Limitador del progreso de la unión: deja pasar siempre el cambio de fase, de lote o de lotes sellados y el 100 %.
#[derive(Debug)]
pub struct MergeGate {
    throttle: Throttle,
    last: Option<(String, u32, u32, usize, u32)>,
}

impl MergeGate {
    pub fn new() -> Self {
        Self { throttle: Throttle::standard(), last: None }
    }

    pub fn allow(&mut self, now: Instant, p: &crate::merge::Progress) -> bool {
        let key = (p.phase.clone(), p.lot, p.lots_sealed, p.outcomes.len(), p.extra_lots);
        let changed = self.last.as_ref() != Some(&key);
        let ok = self.throttle.allow(now, changed || p.pct >= 1.0);
        if ok {
            self.last = Some(key);
        }
        ok
    }
}

impl Default for MergeGate {
    fn default() -> Self {
        Self::new()
    }
}

/// Limitador del progreso del análisis: el último (hechos == total) siempre pasa.
#[derive(Debug)]
pub struct AnalyzeGate(Throttle);

impl AnalyzeGate {
    pub fn new() -> Self {
        Self(Throttle::standard())
    }

    pub fn allow(&mut self, now: Instant, done: u32, total: u32) -> bool {
        self.0.allow(now, done >= total)
    }
}

impl Default for AnalyzeGate {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(base: Instant, n: u64) -> Instant {
        base + Duration::from_millis(n)
    }

    #[test]
    fn the_first_event_always_passes() {
        let mut t = Throttle::standard();
        assert!(t.allow(Instant::now(), false));
    }

    #[test]
    fn a_burst_of_1000_events_in_one_second_lets_through_at_most_30_plus_one() {
        let base = Instant::now();
        let mut t = Throttle::standard();
        let passed = (0..1000u64).filter(|i| t.allow(ms(base, *i), false)).count();
        // 1000 eventos en 999 ms: el intervalo mínimo es 33,3 ms, así que pasan 30 (0, 34, 68, ...).
        assert!((29..=31).contains(&passed), "pasaron {passed}");
    }

    #[test]
    fn never_more_than_30_in_any_one_second_window() {
        let base = Instant::now();
        let mut t = Throttle::standard();
        let times: Vec<u64> = (0..5000u64).filter(|i| t.allow(ms(base, *i), false)).collect();
        for (i, start) in times.iter().enumerate() {
            let in_window = times[i..].iter().take_while(|x| **x < start + 1000).count();
            assert!(in_window <= 30, "ventana desde {start} ms: {in_window}");
        }
    }

    #[test]
    fn important_events_always_pass_even_inside_the_interval() {
        let base = Instant::now();
        let mut t = Throttle::standard();
        assert!(t.allow(base, false));
        assert!(!t.allow(ms(base, 5), false));
        assert!(t.allow(ms(base, 6), true), "el último de la serie no se pierde");
    }

    fn progress(phase: &str, lot: u32, sealed: u32, pct: f64) -> crate::merge::Progress {
        crate::merge::Progress { phase: phase.into(), lot, lots_total: 3, pdfs_done: 0, pages_done: 0, lots_sealed: sealed, pct, outcomes: Vec::new(), extra_lots: 0, run_id: None }
    }

    #[test]
    fn merge_gate_drops_repeats_but_keeps_lot_changes_and_the_end() {
        let base = Instant::now();
        let mut g = MergeGate::new();
        assert!(g.allow(base, &progress("merging", 1, 0, 0.01)));
        assert!(!g.allow(ms(base, 3), &progress("merging", 1, 0, 0.02)));
        assert!(g.allow(ms(base, 4), &progress("merging", 2, 1, 0.4)), "cambio de lote");
        assert!(!g.allow(ms(base, 5), &progress("merging", 2, 1, 0.41)));
        assert!(g.allow(ms(base, 6), &progress("merging", 2, 1, 1.0)), "100 %");
    }

    #[test]
    fn analyze_gate_always_lets_the_last_through() {
        let base = Instant::now();
        let mut g = AnalyzeGate::new();
        let passed: Vec<u32> = (1..=100u32).filter(|i| g.allow(ms(base, u64::from(*i)), *i, 100)).collect();
        assert!(passed.len() <= 5, "{passed:?}");
        assert_eq!(passed.last(), Some(&100));
    }

    #[test]
    fn slow_events_all_pass() {
        let base = Instant::now();
        let mut t = Throttle::standard();
        assert!((0..10u64).all(|i| t.allow(ms(base, i * 100), false)));
    }
}
