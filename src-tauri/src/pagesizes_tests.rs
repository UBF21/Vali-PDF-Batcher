use super::*;
use crate::engine::Inspected;
use std::sync::atomic::{AtomicU32, Ordering};

/// Lector que cuenta cuántas veces se le pregunta y devuelve tamaños fijos.
struct Counting(AtomicU32);

impl PdfReader for Counting {
    fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
        Ok(Inspected { pages: 2 })
    }

    fn page_sizes(&self, _: &Path, _: Option<&str>) -> Result<Vec<(f32, f32)>, EngineError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok(vec![(595.0, 842.0), (612.0, 792.0)])
    }
}

fn file(dir: &Path, name: &str, body: &str) -> PathBuf {
    let p = dir.join(name);
    std::fs::write(&p, body).unwrap();
    p
}

#[test]
fn the_second_call_for_the_same_file_is_answered_from_the_cache() {
    let t = tempfile::tempdir().unwrap();
    let p = file(t.path(), "a.pdf", "x");
    let (reader, cache) = (Counting(AtomicU32::new(0)), SizeCache::default());
    let first = page_sizes(&reader, &cache, &p, None).unwrap();
    assert_eq!(first, vec![(595.0, 842.0), (612.0, 792.0)]);
    assert_eq!(page_sizes(&reader, &cache, &p, None).unwrap(), first);
    assert_eq!(reader.0.load(Ordering::SeqCst), 1);
    assert_eq!(cache.len(), 1);
}

#[test]
fn a_changed_file_is_read_again() {
    let t = tempfile::tempdir().unwrap();
    let p = file(t.path(), "a.pdf", "x");
    let (reader, cache) = (Counting(AtomicU32::new(0)), SizeCache::default());
    page_sizes(&reader, &cache, &p, None).unwrap();
    std::fs::write(&p, "xx más largo").unwrap();
    page_sizes(&reader, &cache, &p, None).unwrap();
    assert_eq!(reader.0.load(Ordering::SeqCst), 2, "otro tamaño de archivo = otra clave");
}

#[test]
fn a_document_opened_with_a_password_never_enters_the_cache() {
    let t = tempfile::tempdir().unwrap();
    let p = file(t.path(), "a.pdf", "x");
    let (reader, cache) = (Counting(AtomicU32::new(0)), SizeCache::default());
    page_sizes(&reader, &cache, &p, Some("clave-e2e")).unwrap();
    page_sizes(&reader, &cache, &p, Some("clave-e2e")).unwrap();
    assert_eq!(reader.0.load(Ordering::SeqCst), 2);
    assert!(cache.is_empty());
}

#[test]
fn the_cache_has_a_cap_and_drops_the_oldest_entries() {
    let t = tempfile::tempdir().unwrap();
    let (reader, cache) = (Counting(AtomicU32::new(0)), SizeCache::new(2));
    let files: Vec<PathBuf> = (0..3).map(|i| file(t.path(), &format!("{i}.pdf"), "x")).collect();
    for f in &files {
        page_sizes(&reader, &cache, f, None).unwrap();
    }
    assert_eq!(cache.len(), 2);
    page_sizes(&reader, &cache, &files[2], None).unwrap();
    assert_eq!(reader.0.load(Ordering::SeqCst), 3, "la última sigue en la caché");
    page_sizes(&reader, &cache, &files[0], None).unwrap();
    assert_eq!(reader.0.load(Ordering::SeqCst), 4, "la primera fue expulsada");
}

#[test]
fn a_missing_file_is_not_cached_and_a_reader_without_support_reports_an_error() {
    let (reader, cache) = (Counting(AtomicU32::new(0)), SizeCache::default());
    assert!(page_sizes(&reader, &cache, Path::new("no-existe-nunca.pdf"), None).is_ok(), "el doble no mira el disco");
    assert!(cache.is_empty());
    struct Broken;
    impl PdfReader for Broken {
        fn inspect(&self, _: &Path, _: Option<&str>) -> Result<Inspected, EngineError> {
            Ok(Inspected { pages: 0 })
        }
    }
    let e = page_sizes(&Broken, &cache, Path::new("a.pdf"), None).unwrap_err();
    assert!(matches!(e, EngineError::Io(_)), "{e:?}");
}
