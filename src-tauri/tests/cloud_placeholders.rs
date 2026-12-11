//! Archivos «solo en la nube» REALES, sin OneDrive: un proveedor de sincronización de pruebas se registra con la API de archivos en la
//! nube de Windows (cldapi/cldflt, el mismo mecanismo que usa OneDrive «Archivos a petición») y crea marcadores de posición no
//! hidratados. Windows les pone `RECALL_ON_DATA_ACCESS`, y leerlos dispara la descarga (aquí, la devolución de llamada del proveedor).
//! Comprueba que la app los detecta SIN leerlos, los deja pendientes, y que tras hidratarlos (descarga real) ya se analizan.
#![cfg(windows)]
mod common;

use common::*;
use std::os::windows::fs::MetadataExt;
use std::path::Path;
use common::cloud_provider::{provider, FETCHES};
use std::sync::atomic::Ordering;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::cloud::is_cloud_only;
use vali_pdf_batcher_lib::models::DocStatus;

const RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
/// Primera factura PDF del corpus (busca en subcarpetas); el corpus nunca se modifica, solo se lee.
fn first_pdf(dir: &Path) -> Option<std::path::PathBuf> {
    let mut entries: Vec<_> = std::fs::read_dir(dir).ok()?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    entries.sort();
    entries.iter().find(|p| p.extension().is_some_and(|x| x == "pdf")).cloned().or_else(|| entries.iter().filter(|p| p.is_dir()).find_map(|d| first_pdf(d)))
}

#[test]
fn real_cloud_placeholders_are_detected_unread_and_hydrate_on_demand() {
    let e = require_engines!();
    let tmp = tempfile::tempdir().unwrap();
    // El contenido es una factura real del corpus si está; si no, un PDF sintético.
    let corpus = manifest().join("..").join("..").join("facturacion-varios-migracion");
    let real = first_pdf(&corpus);
    let bytes: Vec<u8> = match real {
        Some(p) => std::fs::read(p).unwrap(),
        None => build_pdf(&Spec::new("nube", 2)), // sin corpus: PDF sintético
    };
    let content: &'static Vec<u8> = Box::leak(Box::new(bytes));
    let _root = provider(tmp.path(), &["a.pdf", "b.pdf"], content);

    let a = tmp.path().join("a.pdf");
    let attrs = std::fs::metadata(&a).unwrap().file_attributes();
    assert!(attrs & RECALL_ON_DATA_ACCESS != 0, "Windows marcó el marcador como RECALL_ON_DATA_ACCESS (atributos {attrs:#x})");
    assert!(is_cloud_only(&a));
    let before = FETCHES.load(Ordering::SeqCst);
    let doc = inspect_one(&e.reader, &a.to_string_lossy(), None);
    assert_eq!(doc.status, DocStatus::CloudOnly);
    assert_eq!(doc.size, content.len() as u64, "el tamaño es el de la nube, sin descargar");
    assert_eq!(FETCHES.load(Ordering::SeqCst), before, "inspeccionarlo NO descarga nada");
    assert!(std::fs::metadata(&a).unwrap().file_attributes() & RECALL_ON_DATA_ACCESS != 0, "sigue sin hidratar");

    // Hidratación real: al leerlo, Windows pide los datos al proveedor y el archivo pasa a ser local.
    let read = std::fs::read(&a).expect("leer dispara la descarga");
    assert_eq!(read.len(), content.len());
    assert!(FETCHES.load(Ordering::SeqCst) > before, "Windows pidió los datos al proveedor");
    assert!(!is_cloud_only(&a), "tras la descarga ya es local");
    let doc = inspect_one(&e.reader, &a.to_string_lossy(), None);
    assert_eq!(doc.status, DocStatus::Ok);
    // El otro sigue en la nube.
    assert!(is_cloud_only(&tmp.path().join("b.pdf")));
}
