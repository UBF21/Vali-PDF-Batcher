//! Pausa por tramos (P3). Un lote grande se une por tramos de documentos consecutivos a PDF intermedios (`<lote>.part.t1`, `.t2`…)
//! y luego se concatenan: entre tramo y tramo se puede pausar o cancelar sin suspender ningún proceso (la pausa de un proceso externo
//! es comportamiento que los antivirus marcan). Aquí vive lo puro: el reparto en tramos, la espera de pausa y la limpieza.
use crate::engine::MergeInput;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

/// Tope de páginas de un tramo.
pub const STEP_PAGES: u32 = 150;
/// Tope de bytes de originales de un tramo (64 MB).
pub const STEP_BYTES: u64 = 64 * 1024 * 1024;

/// Páginas y bytes que una entrada aporta a un tramo.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Weight {
    pub pages: u32,
    pub bytes: u64,
}

/// Reparte las entradas, en orden, en tramos consecutivos: cada tramo respeta los topes salvo una única entrada más grande que un
/// tope, que es un tramo por sí sola. Cubre todo, sin huecos ni solapes. Vacío si no hay entradas.
pub fn chunk_weights(weights: &[Weight], max_pages: u32, max_bytes: u64) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let (mut start, mut pages, mut bytes) = (0usize, 0u64, 0u64);
    for (i, w) in weights.iter().enumerate() {
        let over = pages + u64::from(w.pages) > u64::from(max_pages) || bytes + w.bytes > max_bytes;
        if i > start && over {
            out.push(start..i);
            (start, pages, bytes) = (i, 0, 0);
        }
        pages += u64::from(w.pages);
        bytes += w.bytes;
    }
    if start < weights.len() {
        out.push(start..weights.len());
    }
    out
}

/// Peso de cada entrada: sus páginas seleccionadas y su tamaño (el del análisis; si falta, el del disco; 0 si no se sabe).
pub fn input_weights(inputs: &[MergeInput]) -> Vec<Weight> {
    inputs
        .iter()
        .map(|i| Weight {
            pages: i.selected_pages(),
            bytes: i.size.or_else(|| std::fs::metadata(&i.path).ok().map(|m| m.len())).unwrap_or(0),
        })
        .collect()
}

/// Tramos de un lote con los topes dados.
pub fn chunk_inputs(inputs: &[MergeInput], max_pages: u32, max_bytes: u64) -> Vec<Range<usize>> {
    chunk_weights(&input_weights(inputs), max_pages, max_bytes)
}

/// Espera mientras `pause` esté activa y no se cancele; avisa con `on_change(true)` al empezar a esperar y `on_change(false)` al
/// terminar. Devuelve `true` si tuvo que esperar. Sin pausa no hace nada.
pub fn wait_if_paused(pause: &AtomicBool, cancel: &AtomicBool, mut on_change: impl FnMut(bool)) -> bool {
    if !pause.load(Ordering::SeqCst) || cancel.load(Ordering::SeqCst) {
        return false;
    }
    on_change(true);
    while pause.load(Ordering::SeqCst) && !cancel.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(50));
    }
    on_change(false);
    true
}

/// Ruta del PDF intermedio del tramo `k` (desde 1): junto al `.part` del lote, en la carpeta de salida de la persona.
pub fn step_path(part: &Path, k: usize) -> PathBuf {
    PathBuf::from(format!("{}.t{k}", part.display()))
}

/// Los intermedios de un lote: se borran siempre al soltarlos (éxito, fallo, cancelación o pánico). Llevan el contenido ya
/// descifrado de los orígenes cifrados: no pueden quedar en disco.
#[derive(Default)]
pub struct StepFiles {
    files: Vec<PathBuf>,
}

impl StepFiles {
    pub fn track(&mut self, p: PathBuf) {
        self.files.push(p);
    }
}

impl Drop for StepFiles {
    fn drop(&mut self) {
        for f in &self.files {
            let _ = std::fs::remove_file(crate::originals::long(f));
        }
    }
}

/// ¿Es el nombre de un intermedio de tramo («….pdf.part.t12»)?
fn is_step_name(name: &str) -> bool {
    name.rsplit_once(".part.t").is_some_and(|(_, k)| !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()))
}

/// Borra los intermedios huérfanos (de una corrida que murió) con más de `min_age`, en `dir` y en sus subcarpetas directas.
/// Devuelve cuántos borró.
pub fn remove_orphans(dir: &Path, min_age: Duration) -> usize {
    let now = SystemTime::now();
    let old = |p: &Path| std::fs::metadata(p).and_then(|m| m.modified()).is_ok_and(|t| now.duration_since(t).is_ok_and(|a| a >= min_age));
    let mut removed = 0;
    let mut scan = |d: &Path| -> Vec<PathBuf> {
        let mut subs = Vec::new();
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let p = e.path();
            if e.file_type().is_ok_and(|t| t.is_dir()) {
                subs.push(p);
            } else if is_step_name(&e.file_name().to_string_lossy()) && old(&p) && std::fs::remove_file(&p).is_ok() {
                removed += 1;
            }
        }
        subs
    };
    for sub in scan(dir) {
        scan(&sub);
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(pages: u32, bytes: u64) -> Weight {
        Weight { pages, bytes }
    }

    fn covers(ranges: &[Range<usize>], n: usize) -> bool {
        let mut next = 0;
        for r in ranges {
            if r.start != next || r.end <= r.start {
                return false;
            }
            next = r.end;
        }
        next == n
    }

    #[test]
    fn a_small_lot_is_a_single_step() {
        assert_eq!(chunk_weights(&[w(10, 1), w(20, 1)], STEP_PAGES, STEP_BYTES), vec![0..2]);
        assert!(chunk_weights(&[], STEP_PAGES, STEP_BYTES).is_empty());
    }

    #[test]
    fn eight_documents_of_200_pages_make_eight_steps() {
        let docs = vec![w(200, 1 << 20); 8];
        let r = chunk_weights(&docs, STEP_PAGES, STEP_BYTES);
        assert_eq!(r.len(), 8, "cada documento supera por sí solo el tope de páginas: un tramo por documento");
        assert!(covers(&r, 8));
    }

    #[test]
    fn steps_respect_both_limits_and_keep_the_order() {
        let docs: Vec<Weight> = (0..40).map(|i| w(7 + i % 5, u64::from(1 + i % 3) * 8 * 1024 * 1024)).collect();
        let r = chunk_weights(&docs, STEP_PAGES, STEP_BYTES);
        assert!(covers(&r, docs.len()));
        for step in &r {
            let (p, b) = docs[step.clone()].iter().fold((0u32, 0u64), |a, d| (a.0 + d.pages, a.1 + d.bytes));
            // Solo un único documento mayor que el tope puede pasarse; aquí ninguno lo es.
            assert!(p <= STEP_PAGES && b <= STEP_BYTES, "{step:?}: {p} págs, {b} bytes");
        }
        assert!(r.len() > 1);
    }

    #[test]
    fn a_single_oversized_document_is_its_own_step() {
        let docs = [w(10, 1), w(900, 1), w(10, 1)];
        assert_eq!(chunk_weights(&docs, STEP_PAGES, STEP_BYTES), vec![0..1, 1..2, 2..3]);
        let heavy = [w(1, 100 * 1024 * 1024), w(1, 1)];
        assert_eq!(chunk_weights(&heavy, STEP_PAGES, STEP_BYTES), vec![0..1, 1..2]);
    }

    #[test]
    fn the_limits_are_inclusive() {
        let docs = [w(75, 1), w(75, 1), w(1, 1)];
        assert_eq!(chunk_weights(&docs, STEP_PAGES, STEP_BYTES), vec![0..2, 2..3]);
    }

    #[test]
    fn chunking_covers_everything_for_many_shapes() {
        for n in [1usize, 2, 3, 17, 100] {
            for (mp, mb) in [(1, 1), (5, 10), (150, 64 << 20), (u32::MAX, u64::MAX)] {
                let docs: Vec<Weight> = (0..n).map(|i| w(1 + (i as u32 * 7) % 9, 1 + (i as u64 * 13) % 11)).collect();
                assert!(covers(&chunk_weights(&docs, mp, mb), n), "n={n} mp={mp} mb={mb}");
            }
        }
    }

    #[test]
    fn wait_if_paused_does_not_wait_without_a_pause_and_stops_on_cancel() {
        let (pause, cancel) = (AtomicBool::new(false), AtomicBool::new(false));
        assert!(!wait_if_paused(&pause, &cancel, |_| panic!("sin pausa no se avisa")));
        pause.store(true, Ordering::SeqCst);
        let seen = std::cell::RefCell::new(Vec::new());
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(120));
                pause.store(false, Ordering::SeqCst);
            });
            assert!(wait_if_paused(&pause, &cancel, |p| seen.borrow_mut().push(p)));
        });
        assert_eq!(*seen.borrow(), vec![true, false]);
        pause.store(true, Ordering::SeqCst);
        cancel.store(true, Ordering::SeqCst);
        assert!(!wait_if_paused(&pause, &cancel, |_| panic!("cancelado: no se espera")));
    }

    #[test]
    fn step_files_are_removed_on_drop_and_orphans_by_age() {
        let t = tempfile::tempdir().unwrap();
        let part = t.path().join("Lote_001.pdf.part");
        let (a, b) = (step_path(&part, 1), step_path(&part, 2));
        std::fs::write(&a, b"x").unwrap();
        std::fs::write(&b, b"y").unwrap();
        {
            let mut g = StepFiles::default();
            g.track(a.clone());
            g.track(b.clone());
        }
        assert!(!a.exists() && !b.exists());
        // Huérfanos: solo los nombres de tramo y solo los viejos; un `.part` normal no se toca.
        std::fs::create_dir(t.path().join("sub")).unwrap();
        let orphan = t.path().join("sub").join("Lote_002.pdf.part.t3");
        let normal = t.path().join("Lote_003.pdf.part");
        let other = t.path().join("nota.t3");
        for p in [&orphan, &normal, &other] {
            std::fs::write(p, b"z").unwrap();
        }
        assert_eq!(remove_orphans(t.path(), Duration::from_secs(3600)), 0, "recientes: no se tocan");
        assert_eq!(remove_orphans(t.path(), Duration::ZERO), 1);
        assert!(!orphan.exists() && normal.exists() && other.exists());
    }

    #[test]
    fn step_names_are_recognised_exactly() {
        assert!(is_step_name("Lote_001.pdf.part.t1") && is_step_name("x.pdf.part.t12"));
        assert!(!is_step_name("x.pdf.part") && !is_step_name("x.pdf.part.t") && !is_step_name("x.pdf.part.tx1") && !is_step_name("x.t1"));
    }
}
