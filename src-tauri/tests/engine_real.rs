use std::path::PathBuf;
use vali_pdf_batcher_lib::engine::{pdfium::PdfiumReader, qpdf::QpdfMerger, MergeInput, PdfMerger, PdfReader};

fn corpus() -> Vec<PathBuf> {
    let dir = std::env::var("VALI_CORPUS").expect("define VALI_CORPUS con una carpeta de PDFs");
    vali_pdf_batcher_lib::scan::expand_paths(&[dir]).into_iter().map(PathBuf::from).collect()
}

#[test]
#[ignore]
fn reads_page_counts_and_merges_the_corpus() {
    let res = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
    let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries/qpdf-x86_64-pc-windows-msvc.exe");
    let reader = PdfiumReader::new(&res).unwrap();
    let mut inputs = Vec::new();
    for p in corpus() {
        match reader.inspect(&p, None) {
            Ok(i) => inputs.push(MergeInput { path: p, password: None, pages: i.pages, size: None, modified: None, ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }),
            Err(e) => println!("omitido {}: {e}", p.display()),
        }
    }
    let out = std::env::temp_dir().join("vali_spike_out.pdf");
    let written = QpdfMerger::new(bin).merge(&inputs, &out).unwrap();
    let expected: u32 = inputs.iter().map(|i| i.pages).sum();
    assert_eq!(written, expected);
    let reread = reader.inspect(&out, None).unwrap().pages;
    assert_eq!(reread, expected, "PDFium relee un PDF con las páginas esperadas");
}
