//! Comprueba que los binarios descargados (pdfium.dll y qpdf) se encuentran y funcionan con las
//! rutas que usa la aplicación. Si los binarios no están (CI, otra máquina) las pruebas se saltan
//! sin fallar: los binarios están excluidos de git, ver docs/spike-motor-pdf.md.
use std::fs;
use std::path::{Path, PathBuf};
use vali_pdf_batcher_lib::engine::{pdfium::PdfiumReader, qpdf::QpdfMerger, MergeInput, PdfMerger, PdfReader};

fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// PDF mínimo de `pages` páginas en blanco, con tabla xref correcta.
fn tiny_pdf(pages: usize) -> Vec<u8> {
    let mut objs: Vec<String> = vec!["<< /Type /Catalog /Pages 2 0 R >>".into()];
    let kids: Vec<String> = (0..pages).map(|i| format!("{} 0 R", 3 + i)).collect();
    objs.push(format!("<< /Type /Pages /Kids [{}] /Count {pages} >>", kids.join(" ")));
    for _ in 0..pages {
        objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>".into());
    }
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, body) in objs.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).as_bytes());
    for o in offsets {
        out.extend_from_slice(format!("{o:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).as_bytes(),
    );
    out
}

fn write_pdf(dir: &Path, name: &str, pages: usize) -> PathBuf {
    let p = dir.join(name);
    fs::write(&p, tiny_pdf(pages)).unwrap();
    p
}

/// Carpetas candidatas: la de desarrollo (`src-tauri/...`) y la que deja el build script de
/// Tauri junto al ejecutable (`target/<perfil>`), que reproduce la disposición instalada.
fn layouts() -> Vec<(String, PathBuf, PathBuf)> {
    let mut v = vec![(
        "src-tauri".to_string(),
        manifest().join("resources"),
        manifest().join("binaries/qpdf-x86_64-pc-windows-msvc.exe"),
    )];
    // Cargo expone la ruta del binario de la app (target/<perfil>/Vali-PDF-Batcher.exe); el build
    // script de Tauri deja ahí `qpdf.exe`, sus DLL y `resources/`.
    if let Some(exe) = option_env!("CARGO_BIN_EXE_Vali-PDF-Batcher") {
        if let Some(profile_dir) = Path::new(exe).parent() {
            v.push((
                "target (disposición instalada)".to_string(),
                // Igual que `build_engines`: resource_dir() (= carpeta del exe en Windows) + "resources".
                profile_dir.join("resources"),
                profile_dir.join("qpdf.exe"),
            ));
        }
    }
    v
}

#[test]
fn real_binaries_read_and_merge_tiny_pdfs() {
    if !cfg!(windows) {
        eprintln!("saltada: los binarios descargados son de Windows");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let a = write_pdf(tmp.path(), "a.pdf", 1);
    let b = write_pdf(tmp.path(), "b.pdf", 2);
    let available: Vec<_> = layouts()
        .into_iter()
        .filter(|(name, res, qpdf)| {
            let ok = res.join("pdfium.dll").is_file() && qpdf.is_file();
            if !ok {
                eprintln!("saltada la disposición «{name}»: faltan pdfium.dll o qpdf en {}", res.display());
            }
            ok
        })
        .collect();
    let Some((reader_name, reader_res, _)) = available.last() else {
        eprintln!("saltada: no hay binarios descargados");
        return;
    };
    // PDFium se enlaza una sola vez por proceso (un segundo PdfiumReader falla con
    // PdfiumLibraryBindingsAlreadyInitialized), así que hay un único lector; se prefiere el de la
    // disposición instalada (la última), que es la que usa la app.
    let reader = PdfiumReader::new(reader_res).unwrap_or_else(|e| panic!("[{reader_name}] {e}"));
    assert_eq!(reader.inspect(&a, None).unwrap().pages, 1);
    assert_eq!(reader.inspect(&b, None).unwrap().pages, 2);

    for (name, _, qpdf) in &available {
        let out = tmp.path().join(format!("out-{}.pdf", name.len()));
        let inputs = [
            MergeInput { path: a.clone(), password: None, pages: 1, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() },
            MergeInput { path: b.clone(), password: None, pages: 2, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() },
        ];
        let written = QpdfMerger::new(qpdf.clone()).merge(&inputs, &out).unwrap_or_else(|e| panic!("[{name}] {e}"));
        assert_eq!(written, 3, "[{name}]");
        assert_eq!(reader.inspect(&out, None).unwrap().pages, 3, "[{name}] PDFium relee la unión");
    }
}

/// F-RANGOS con el qpdf real: una entrada con rangos aporta solo esas páginas, en orden, junto a otra entera.
#[test]
fn real_qpdf_merges_only_the_selected_page_ranges() {
    if !cfg!(windows) {
        eprintln!("saltada: los binarios descargados son de Windows");
        return;
    }
    let Some((_, _, qpdf)) = layouts().into_iter().rev().find(|(_, res, q)| res.join("pdfium.dll").is_file() && q.is_file()) else {
        eprintln!("saltada: no hay binarios descargados");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let a = write_pdf(tmp.path(), "a.pdf", 10);
    let b = write_pdf(tmp.path(), "b.pdf", 2);
    let mut ranged = MergeInput::plain(a, None, 10);
    ranged.ranges = vec![vali_pdf_batcher_lib::engine::PageRange { from: 1, to: 3 }, vali_pdf_batcher_lib::engine::PageRange { from: 5, to: 5 }, vali_pdf_batcher_lib::engine::PageRange { from: 9, to: 10 }];
    assert!(ranged.check_ranges().is_ok());
    let inputs = [ranged, MergeInput::plain(b, None, 2)];
    let out = tmp.path().join("out.pdf");
    let written = QpdfMerger::new(qpdf).merge(&inputs, &out).unwrap();
    assert_eq!(written, 6 + 2, "6 páginas seleccionadas de a.pdf y las 2 de b.pdf");
}
