//! E2E del motor sin ventana, con PDFium y qpdf reales: carpeta -> análisis -> plan -> unión -> verificación
//! independiente (PDFium relee cada lote). Se salta sola si faltan los binarios.
//! Es la parte automatizable de docs/verificacion-manual-m1.md; lo que exige ver la ventana sigue en esa lista.
mod common;

use common::*;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use vali_pdf_batcher_lib::analyze::inspect_one;
use vali_pdf_batcher_lib::engine::{MergeInput, PdfReader};
use vali_pdf_batcher_lib::merge::{run_merge, Conflict, Layout, LotJob, LotResult, LotStatus, MergeRequest};
use vali_pdf_batcher_lib::models::{DocInfo, DocStatus, Plan, PlanConfig};
use vali_pdf_batcher_lib::order::{sort_docs, OrderKey};
use vali_pdf_batcher_lib::{plan::plan_lots, scan::expand_paths};

const CFG: PlanConfig = PlanConfig { max_pages: Some(50), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };

/// Carpeta -> documentos analizados con PDFium y ordenados de forma natural.
fn analyze(e: &Engines, dir: &Path, passwords: &BTreeMap<&str, &str>) -> Vec<DocInfo> {
    let mut docs: Vec<DocInfo> = expand_paths(&[dir.to_string_lossy().into_owned()])
        .iter()
        .map(|p| {
            let name = p.rsplit(['/', '\\']).next().unwrap_or(p);
            inspect_one(&e.reader, p, passwords.get(name).copied())
        })
        .collect();
    sort_docs(&mut docs, OrderKey::Natural, false);
    docs
}

fn request(docs: &[DocInfo], plan: &Plan, dest: &Path, passwords: &BTreeMap<&str, &str>) -> MergeRequest {
    MergeRequest {
        lots: plan
            .lots
            .iter()
            .map(|l| LotJob {
                n: l.n,
                inputs: l
                    .docs
                    .iter()
                    .map(|i| MergeInput {
                        path: docs[*i].path.clone().into(),
                        password: passwords.get(docs[*i].name.as_str()).map(|p| (*p).into()),
                        pages: docs[*i].pages.unwrap_or(0),
                        // Como la interfaz: lo que vio el análisis, para revalidar antes de unir.
                        size: Some(docs[*i].size),
                        modified: Some(docs[*i].modified), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() })
                    .collect(),
                first: docs[l.docs[0]].name.clone(),
                last: docs[*l.docs.last().unwrap_or(&l.docs[0])].name.clone(),
                folder: String::new(),
            })
            .collect(),
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: Default::default(),
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

fn run(e: &Engines, req: &MergeRequest) -> Vec<LotResult> {
    run_merge(req, &e.merger(), &AtomicBool::new(false), &mut |_| {})
}

fn files_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
        .unwrap_or_default();
    v.sort();
    v
}

fn all_files(dir: &Path) -> BTreeMap<PathBuf, (u64, u64)> {
    let mut m = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                m.insert(p.clone(), fingerprint(&p));
            }
        }
    }
    m
}

/// Crea `<label>.pdf` con `pages` páginas; el texto de cada página es «<label> p<n>».
fn doc(dir: &Path, label: &str, pages: usize) -> PathBuf {
    write_spec(dir, &format!("{label}.pdf"), &Spec::new(label, pages))
}

// ---------------------------------------------------------------------------------------------

#[test]
fn mixed_folder_end_to_end_with_real_engines() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let d = input.path();
    for (label, pages) in [("d01", 12), ("d02", 6), ("d03", 30), ("d04", 22), ("d05", 28), ("d06", 31)] {
        doc(d, label, pages);
    }
    fs::create_dir_all(d.join("sub")).unwrap();
    doc(&d.join("sub"), "e07", 4);
    // No entran a ningún lote: cifrado sin clave y archivo cortado.
    let plain = write_pdf(d, "x_plano.pdf", 5);
    encrypt(&e.qpdf, &plain, &d.join("x_cifrado.pdf"), "clave", "dueño", Enc::Aes256);
    fs::remove_file(&plain).unwrap();
    let good = build_pdf(&Spec::new("c", 6));
    fs::write(d.join("x_cortado.pdf"), &good[..good.len() / 3]).unwrap();
    // Fuera del alcance: no es PDF.
    fs::write(d.join("notas.txt"), b"hola").unwrap();
    let before = all_files(d);

    let docs = analyze(e, d, &BTreeMap::new());
    assert_eq!(docs.len(), 9, "7 PDFs válidos + cifrado + cortado; notas.txt no cuenta");
    let status = |n: &str| docs.iter().find(|x| x.name == n).map(|x| x.status);
    assert_eq!(status("x_cifrado.pdf"), Some(DocStatus::NeedsPassword));
    assert_eq!(status("x_cortado.pdf"), Some(DocStatus::Corrupt));

    let plan = plan_lots(&docs, &CFG).unwrap();
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![48, 50, 35]);
    assert_eq!(plan.pending.len(), 2);
    // Ningún documento partido ni repetido.
    let mut used: Vec<usize> = plan.lots.iter().flat_map(|l| l.docs.clone()).chain(plan.pending.clone()).collect();
    used.sort();
    assert_eq!(used, (0..9).collect::<Vec<_>>());

    let out = output.path().join("Unidos");
    let results = run(e, &request(&docs, &plan, &out, &BTreeMap::new()));
    assert_eq!(results.len(), 3);
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed), "{results:?}");
    assert_eq!(files_in(&out), vec!["Lote_001_p48.pdf", "Lote_002_p50.pdf", "Lote_003_p35.pdf"]);

    // Verificación independiente: PDFium relee cada lote y el texto de las páginas va en orden.
    let expected = [(48, "(d01 p1)", "(d03 p30)"), (50, "(d04 p1)", "(d05 p28)"), (35, "(d06 p1)", "(e07 p4)")];
    for ((name, (pages, first, last)), r) in files_in(&out).iter().zip(expected).zip(&results) {
        let f = out.join(name);
        assert_eq!(e.reader.inspect(&f, None).unwrap().pages, pages, "{name}");
        assert_eq!(r.pages, pages);
        assert_eq!(r.bytes, fs::metadata(&f).unwrap().len());
        let text = qdf(&e.qpdf, &f, None);
        assert!(pos(&text, first) < pos(&text, last), "{name}: orden de páginas");
    }
    // Originales intactos y ningún `.part` ni archivo suelto en la carpeta de entrada.
    assert_eq!(all_files(d), before, "los PDFs originales cambiaron");
}

#[test]
fn supplying_the_password_moves_an_encrypted_document_into_the_lots() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let d = input.path();
    doc(d, "a1", 10);
    let plain = write_pdf(d, "secreto_plano.pdf", 20);
    encrypt(&e.qpdf, &plain, &d.join("a2_secreto.pdf"), "ñandú 123", "dueño", Enc::Aes128);
    fs::remove_file(&plain).unwrap();
    doc(d, "a3", 15);

    let docs = analyze(e, d, &BTreeMap::new());
    assert_eq!(plan_lots(&docs, &CFG).unwrap().pending.len(), 1, "sin clave queda pendiente");

    let wrong: BTreeMap<&str, &str> = [("a2_secreto.pdf", "no es")].into();
    let docs = analyze(e, d, &wrong);
    assert_eq!(docs.iter().find(|x| x.name == "a2_secreto.pdf").map(|x| x.status), Some(DocStatus::WrongPassword));
    assert_eq!(plan_lots(&docs, &CFG).unwrap().pending.len(), 1, "con clave mala sigue pendiente");

    let right: BTreeMap<&str, &str> = [("a2_secreto.pdf", "ñandú 123")].into();
    let docs = analyze(e, d, &right);
    let plan = plan_lots(&docs, &CFG).unwrap();
    assert!(plan.pending.is_empty());
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![45]);
    let results = run(e, &request(&docs, &plan, output.path(), &right));
    assert_eq!(results[0].status, LotStatus::Sealed, "{results:?}");
    let f = output.path().join("Lote_001_p45.pdf");
    assert_eq!(e.reader.inspect(&f, None).unwrap().pages, 45, "el lote se abre sin clave");
}

#[test]
fn oversized_document_goes_alone_and_merges_for_real() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let d = input.path();
    doc(d, "a1", 10);
    doc(d, "a2", 60);
    doc(d, "a3", 20);
    doc(d, "a4", 15);
    let docs = analyze(e, d, &BTreeMap::new());
    let plan = plan_lots(&docs, &CFG).unwrap();
    assert_eq!(plan.lots.iter().map(|l| (l.pages, l.exceeds)).collect::<Vec<_>>(), vec![(10, false), (60, true), (35, false)]);
    let results = run(e, &request(&docs, &plan, output.path(), &BTreeMap::new()));
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed));
    for (name, pages) in [("Lote_001_p10.pdf", 10), ("Lote_002_p60.pdf", 60), ("Lote_003_p35.pdf", 35)] {
        assert_eq!(e.reader.inspect(&output.path().join(name), None).unwrap().pages, pages);
    }
}

#[test]
fn a_document_with_thousands_of_pages_merges() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    doc(input.path(), "a1_enorme", 3000);
    doc(input.path(), "a2", 5);
    let docs = analyze(e, input.path(), &BTreeMap::new());
    assert_eq!(docs[0].pages, Some(3000));
    let plan = plan_lots(&docs, &CFG).unwrap();
    let results = run(e, &request(&docs, &plan, output.path(), &BTreeMap::new()));
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed), "{results:?}");
    assert_eq!(e.reader.inspect(&output.path().join("Lote_001_p3000.pdf"), None).unwrap().pages, 3000);
}

#[test]
fn cancel_after_the_first_lot_keeps_it_and_leaves_no_part_files() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    for (i, p) in [12, 6, 30, 22, 28, 31].iter().enumerate() {
        doc(input.path(), &format!("d{}", i + 1), *p);
    }
    let before = all_files(input.path());
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let plan = plan_lots(&docs, &CFG).unwrap();
    let out = output.path().join("Unidos");
    let cancel = AtomicBool::new(false);
    let results = run_merge(&request(&docs, &plan, &out, &BTreeMap::new()), &e.merger(), &cancel, &mut |p| {
        if p.lots_sealed >= 1 {
            cancel.store(true, Ordering::SeqCst);
        }
    });
    assert_eq!(results.len(), 1);
    assert_eq!(files_in(&out), vec!["Lote_001_p48.pdf"]);
    assert_eq!(e.reader.inspect(&out.join("Lote_001_p48.pdf"), None).unwrap().pages, 48);
    assert_eq!(all_files(input.path()), before);
}

#[test]
fn a_document_that_disappears_is_excluded_and_its_lot_is_sealed_with_a_notice() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    for (i, p) in [30, 20, 30, 20, 30, 20].iter().enumerate() {
        doc(input.path(), &format!("d{}", i + 1), *p);
    }
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let plan = plan_lots(&docs, &CFG).unwrap();
    assert_eq!(plan.lots.len(), 3, "30+20 por lote");
    // Entre el análisis y la unión alguien borra un archivo del 2.º lote.
    let victim = &docs[plan.lots[1].docs[1]];
    fs::remove_file(&victim.path).unwrap();
    let results = run(e, &request(&docs, &plan, output.path(), &BTreeMap::new()));
    assert_eq!(results.iter().map(|r| r.status).collect::<Vec<_>>(), vec![LotStatus::Sealed; 3]);
    assert!(results[1].warning.as_deref().is_some_and(|w| w.contains("Se excluyó del lote")), "el aviso nombra la exclusión: {:?}", results[1].warning);
    let names = files_in(output.path());
    assert_eq!(names.len(), 3, "los tres lotes existen, el 2.º sin el documento borrado: {names:?}");
    assert!(names.iter().all(|n| !n.ends_with(".part")), "sin `.part`");
}

#[test]
fn conflict_policies_work_on_real_files() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    doc(input.path(), "a", 3);
    doc(input.path(), "b", 4);
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let plan = plan_lots(&docs, &CFG).unwrap();
    let mut req = request(&docs, &plan, output.path(), &BTreeMap::new());

    assert_eq!(run(e, &req)[0].status, LotStatus::Sealed);
    let first = fingerprint(&output.path().join("Lote_001_p7.pdf"));

    req.conflict = Conflict::Rename;
    let r = run(e, &req);
    assert_eq!(r[0].file.as_deref(), Some("Lote_001_p7 (2).pdf"));
    assert_eq!(fingerprint(&output.path().join("Lote_001_p7.pdf")), first, "el existente no se toca");

    req.conflict = Conflict::Skip;
    assert_eq!(run(e, &req)[0].status, LotStatus::Skipped);
    assert_eq!(files_in(output.path()), vec!["Lote_001_p7 (2).pdf", "Lote_001_p7.pdf"]);

    req.conflict = Conflict::Overwrite;
    assert_eq!(run(e, &req)[0].status, LotStatus::Sealed);
    assert_eq!(files_in(output.path()), vec!["Lote_001_p7 (2).pdf", "Lote_001_p7.pdf"], "sobrescribe sin crear otro");
    assert_eq!(e.reader.inspect(&output.path().join("Lote_001_p7.pdf"), None).unwrap().pages, 7);
}

#[test]
fn subfolder_layout_and_accented_template_with_real_engines() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    doc(input.path(), "a", 3);
    doc(input.path(), "b", 4);
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let plan = plan_lots(&docs, &CFG).unwrap();
    let mut req = request(&docs, &plan, &output.path().join("Año ñandú"), &BTreeMap::new());
    req.layout = Layout::Subfolder;
    req.template = "Expediente {n:2} - {primero} a {ultimo} ({paginas} págs)".into();
    let results = run(e, &req);
    assert_eq!(results[0].status, LotStatus::Sealed, "{results:?}");
    let name = results[0].file.clone().unwrap();
    assert_eq!(name, "Expediente 01 - a.pdf a b.pdf (7 págs).pdf");
    let folder = output.path().join("Año ñandú").join(name.trim_end_matches(".pdf"));
    assert_eq!(e.reader.inspect(&folder.join(&name), None).unwrap().pages, 7);
}

// ----------------------------------------------------------------------------------- G4

fn many_docs(dir: &Path, count: usize) -> usize {
    let mut pages_total = 0;
    for i in 0..count {
        let pages = 1 + i % 5;
        pages_total += pages;
        doc(dir, &format!("doc{i:04}"), pages);
    }
    pages_total
}

fn timed_batch(count: usize, max_pages: u32) {
    let Some(e) = common::engines() else {
        eprintln!("saltada: no hay binarios descargados");
        return;
    };
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let total = many_docs(input.path(), count);
    let cfg = PlanConfig { max_pages: Some(max_pages), max_bytes: None, slack_percent: 5, exceeds_ignores_slack: true, split_oversized: false, fill_lookahead: 0 };

    let t0 = Instant::now();
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let t_analyze = t0.elapsed();
    assert!(docs.iter().all(|d| d.status == DocStatus::Ok));
    let plan = plan_lots(&docs, &cfg).unwrap();

    let t1 = Instant::now();
    let results = run(e, &request(&docs, &plan, output.path(), &BTreeMap::new()));
    let t_merge = t1.elapsed();
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed), "{results:?}");
    let merged: u32 = results.iter().map(|r| r.pages).sum();
    assert_eq!(merged as usize, total);
    for r in &results {
        let f = output.path().join(r.file.as_deref().unwrap());
        assert_eq!(e.reader.inspect(&f, None).unwrap().pages, r.pages);
    }
    eprintln!(
        "G4 · {count} archivos, {total} páginas, {} lotes: análisis {:.2?}, unión {:.2?}",
        results.len(),
        t_analyze,
        t_merge
    );
    // Cota holgada (no es una medición): detecta un cuelgue o una regresión de órdenes de magnitud.
    assert!(t_analyze.as_secs() < 60 && t_merge.as_secs() < 120);
}

#[test]
fn g4_hundred_files_are_analyzed_and_merged_in_reasonable_time() {
    timed_batch(100, 50);
}

#[test]
fn g4_five_hundred_files_are_analyzed_and_merged_in_reasonable_time() {
    timed_batch(500, 200);
}

/// Escribe 500 PDFs en `target/corpus-g4` para medir la memoria pico de qpdf desde fuera (ver spike G4).
#[test]
#[ignore]
fn write_g4_corpus_for_memory_measurement() {
    let dir = manifest().join("target").join("corpus-g4");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    eprintln!("{} páginas en {}", many_docs(&dir, 500), dir.display());
}

// ----------------------------------------------------------------------------------- Corpus de muestra

/// Genera una carpeta con un corpus sintético variado para arrastrarla a la app (`pnpm corpus`).
/// Es `#[ignore]`: no forma parte de la suite, solo escribe en `target/corpus-sintetico`.
#[test]
#[ignore]
fn write_demo_corpus_for_manual_testing() {
    let e = require_engines!();
    let dir = manifest().join("target").join("corpus-sintetico");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("Anexos ñ")).unwrap();
    for i in 1..=18 {
        write_spec(&dir, &format!("Informe {i:02}.pdf"), &Spec::new(&format!("Informe {i:02}"), 2 + (i * 7) % 11));
    }
    write_spec(&dir, "Con enlaces y formulario.pdf", &Spec::new("Formulario", 4).with_link().with_field("nombre", "Ana").with_outline());
    write_spec(&dir.join("Anexos ñ"), "Anexo grande.pdf", &Spec::new("Anexo grande", 64));
    write_spec(&dir.join("Anexos ñ"), "Anexo corto.pdf", &Spec::new("Anexo corto", 1));
    let plain = write_pdf(&dir, "tmp.pdf", 6);
    encrypt(&e.qpdf, &plain, &dir.join("Cifrado (clave: vali123).pdf"), "vali123", "dueño", Enc::Aes256);
    fs::remove_file(&plain).unwrap();
    let good = build_pdf(&Spec::new("roto", 8));
    fs::write(dir.join("Dañado.pdf"), &good[..good.len() / 3]).unwrap();
    fs::write(dir.join("Sin páginas.pdf"), zero_page_pdf()).unwrap();
    eprintln!("corpus escrito en {}", dir.display());
}

// ---------------------------------------------------------------------------------------------
// Re-corte por peso real (spec 1): qpdf real y facturas reales del corpus
// ---------------------------------------------------------------------------------------------

/// Facturas reales del corpus (`VALI_CORPUS` o `../facturacion-varios-migracion`), ordenadas; vacío si no existe.
fn invoice_corpus() -> Vec<PathBuf> {
    let dir = std::env::var("VALI_CORPUS").map(PathBuf::from).unwrap_or_else(|_| manifest().join("..").join("..").join("facturacion-varios-migracion"));
    if !dir.is_dir() {
        return Vec::new();
    }
    let mut v: Vec<PathBuf> = expand_paths(&[dir.to_string_lossy().into_owned()]).into_iter().map(PathBuf::from).collect();
    v.sort();
    v
}

/// Copia las `n` primeras facturas a `dir` (el corpus nunca se toca) y devuelve las copias.
fn copy_invoices(dir: &Path, n: usize) -> Vec<PathBuf> {
    invoice_corpus()
        .into_iter()
        .take(n)
        .map(|src| {
            let dst = dir.join(src.file_name().unwrap());
            fs::copy(&src, &dst).unwrap();
            dst
        })
        .collect()
}

fn invoice_request(e: &Engines, files: &[PathBuf], dest: &Path, max_bytes: Option<u64>) -> MergeRequest {
    let inputs: Vec<MergeInput> = files
        .iter()
        .map(|p| {
            let meta = fs::metadata(p).unwrap();
            MergeInput {
                path: p.clone(),
                password: None,
                pages: e.reader.inspect(p, None).unwrap().pages,
                size: Some(meta.len()),
                modified: Some(meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
        })
        .collect();
    let mut extras = vali_pdf_batcher_lib::report::Extras { index_sheet: true, metadata: true, ..Default::default() };
    extras.rules.max_bytes = max_bytes;
    extras.rules.slack_percent = 0;
    MergeRequest {
        lots: vec![LotJob { n: 1, first: "a".into(), last: "z".into(), folder: String::new(), inputs }],
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: Default::default(),
        originals_dir: String::new(),
        bookmarks: true,
        run_id: None,
        post: Default::default(),
        extras,
    }
}

fn sha(p: &Path) -> String {
    vali_pdf_batcher_lib::dupes::sha256_hex(p).unwrap()
}

#[test]
fn recut_real_with_qpdf_and_the_invoice_corpus() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let files = copy_invoices(input.path(), 8);
    if files.len() < 8 {
        eprintln!("saltada: el corpus de facturas reales tiene menos de 8 PDFs");
        return;
    }
    let originals_before: Vec<String> = files.iter().map(|p| sha(p)).collect();
    // 1) Sin límite: se mide cuánto pesa el lote completo (con hoja índice, marcadores y metadatos).
    let probe_dir = tempfile::tempdir().unwrap();
    let probe = run(e, &invoice_request(e, &files, probe_dir.path(), None));
    assert_eq!((probe.len(), probe[0].status), (1, LotStatus::Sealed));
    let probe_bytes = probe[0].bytes;
    // 2) Con límite = peso real - 1 byte y holgura 0: el primer intento se pasa de forma determinista.
    let out = tempfile::tempdir().unwrap();
    let mut req = invoice_request(e, &files, out.path(), Some(probe_bytes - 1));
    req.originals = vali_pdf_batcher_lib::merge::OriginalsMode::Move;
    let mut results = run(e, &req);
    assert!(results.len() >= 2, "debía re-cortarse: {results:?}");
    let limit = probe_bytes - 1;
    let mut pages_total = 0u32;
    for r in &results {
        assert_eq!(r.status, LotStatus::Sealed, "{r:?}");
        assert!(r.bytes <= limit, "la parte {} pesa {} y el límite es {limit}", r.part, r.bytes);
        let path = PathBuf::from(r.output.as_deref().unwrap());
        let (code, _) = run_qpdf(&e.qpdf, &["--check", &path.to_string_lossy()]);
        assert!(code == 0 || code == 3, "qpdf --check falló con {code} en {path:?}");
        let (_, npages) = run_qpdf(&e.qpdf, &["--show-npages", &path.to_string_lossy()]);
        let docs_pages: u32 = r.docs.iter().map(|d| d.pages).sum();
        assert_eq!(npages.trim().parse::<u32>().unwrap(), docs_pages + r.index_pages, "páginas reales = documentos + hoja índice");
        assert_eq!(fs::metadata(&path).unwrap().len(), r.bytes);
        let info = r.recut.as_ref().expect("cada parte lleva su información de re-corte");
        assert_eq!((info.limit_bytes, info.first_bytes, info.parts as usize), (limit, probe_bytes, results.len()));
        pages_total += docs_pages;
    }
    assert_eq!(results.iter().map(|r| r.part).collect::<Vec<_>>(), (1..=results.len() as u32).collect::<Vec<_>>());
    assert!(results[1].file.as_deref().unwrap().contains("001b"), "{:?}", results[1].file);
    // La unión de los documentos de todas las partes es el lote original, en el mismo orden y sin repetir.
    let names: Vec<String> = results.iter().flat_map(|r| r.docs.iter().map(|d| d.name.clone())).collect();
    let expected: Vec<String> = files.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert_eq!(names, expected);
    assert_eq!(pages_total, probe[0].pages - probe[0].index_pages);
    // Ni .part ni carpetas vacías.
    assert!(files_in(out.path()).iter().all(|f| f.ends_with(".pdf")), "{:?}", files_in(out.path()));
    // 3) Los originales (copias de las facturas reales) se mueven solo ahora, con todas las partes selladas, y no cambian.
    assert!(files.iter().all(|p| p.exists()), "hasta aquí ningún original se movió");
    let dir = vali_pdf_batcher_lib::originals::apply_originals(&req, &mut results).expect("hay carpeta de procesados");
    assert!(files.iter().all(|p| !p.exists()));
    let moved: Vec<String> = files.iter().map(|p| sha(&dir.join(p.file_name().unwrap()))).collect();
    assert_eq!(moved, originals_before, "los originales no cambian de contenido");
}

#[test]
fn recut_real_a_single_invoice_over_the_limit_is_sealed_with_a_warning() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let files = copy_invoices(input.path(), 1);
    if files.is_empty() {
        eprintln!("saltada: sin corpus de facturas reales");
        return;
    }
    let out = tempfile::tempdir().unwrap();
    let probe = run(e, &invoice_request(e, &files, out.path(), None));
    let bytes = probe[0].bytes;
    let out2 = tempfile::tempdir().unwrap();
    let results = run(e, &invoice_request(e, &files, out2.path(), Some(bytes - 1)));
    assert_eq!(results.len(), 1, "un documento no se parte");
    let r = &results[0];
    assert_eq!(r.status, LotStatus::Sealed);
    assert!(r.recut.is_none());
    assert_eq!(r.warning_msgs.first().map(|m| m.code.as_str()), Some("engine.recut.singleDoc"));
    let (code, _) = run_qpdf(&e.qpdf, &["--check", r.output.as_deref().unwrap()]);
    assert!(code == 0 || code == 3);
}

#[test]
fn recut_real_that_cannot_fit_is_sealed_with_the_still_over_warning() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let files = copy_invoices(input.path(), 8);
    if files.len() < 8 {
        eprintln!("saltada: el corpus de facturas reales tiene menos de 8 PDFs");
        return;
    }
    // Un límite que ni un solo documento con su hoja índice puede cumplir: se re-corta lo posible y el resto sale con aviso.
    let out = tempfile::tempdir().unwrap();
    let results = run(e, &invoice_request(e, &files, out.path(), Some(20_000)));
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed));
    assert!(results.iter().all(|r| r.bytes > 20_000));
    assert!(results.iter().all(|r| !r.warning_msgs.is_empty()), "cada parte lleva su aviso de peso: {results:?}");
    let names: usize = results.iter().map(|r| r.docs.len()).sum();
    assert_eq!(names, 8, "ningún documento se pierde");
    assert!(files_in(out.path()).iter().all(|f| f.ends_with(".pdf")));
    for r in &results {
        let (code, _) = run_qpdf(&e.qpdf, &["--check", r.output.as_deref().unwrap()]);
        assert!(code == 0 || code == 3);
    }
}

// ---------------------------------------------------------------------------------------------
// Modo dividir (spec B) y optimizar relleno (spec A) con qpdf y PDFium reales.

fn split_request(docs: &[DocInfo], plan: &Plan, dest: &Path) -> MergeRequest {
    use vali_pdf_batcher_lib::engine::PageRange;
    let mut req = request(docs, plan, dest, &BTreeMap::new());
    for (job, lot) in req.lots.iter_mut().zip(&plan.lots) {
        for (input, i) in job.inputs.iter_mut().zip(&lot.docs) {
            let d = &docs[*i];
            if let Some(p) = d.piece {
                // Como la interfaz: páginas y peso del ARCHIVO original, y el rango de la pieza.
                input.pages = p.original_pages;
                input.size = Some(p.original_size);
                input.ranges = vec![PageRange { from: p.from, to: p.to }];
                input.piece = Some(p);
            }
        }
        job.first = docs[lot.docs[0]].name.clone();
        job.last = docs[*lot.docs.last().unwrap()].name.clone();
    }
    for (k, lot) in plan.lots.iter().enumerate() {
        for (input, from) in req.lots[k].inputs.iter_mut().zip(&lot.docs) {
            input.from_pos = lot.advanced.iter().find(|a| a.doc == *from).map(|a| a.from);
        }
    }
    req
}

fn texts(e: &Engines, pdf: &Path) -> Vec<String> {
    let q = qdf(&e.qpdf, pdf, None);
    q.split("BT /F1 12 Tf 20 100 Td (").skip(1).map(|s| s.split(')').next().unwrap().to_string()).collect()
}

#[test]
fn split_real_a_120_page_document_becomes_exact_ranges_and_the_original_moves_only_when_every_piece_is_sealed() {
    let e = require_engines!();
    for fail_a_piece_lot in [false, true] {
        let input = tempfile::tempdir().unwrap();
        let output = tempfile::tempdir().unwrap();
        let big = doc(input.path(), "grande", 120);
        doc(input.path(), "peq1", 5);
        doc(input.path(), "peq2", 10);
        let hash = sha(&big);
        let docs = analyze(e, input.path(), &BTreeMap::new());
        let cfg = PlanConfig { split_oversized: true, ..CFG };
        let pieces = vali_pdf_batcher_lib::plan::expand_splits(&docs, &cfg);
        assert_eq!(pieces.iter().filter(|d| d.piece.is_some()).count(), 3, "120 págs con límite 50: 3 piezas de 40");
        let plan = plan_lots(&pieces, &cfg).unwrap();
        assert!(plan.lots.iter().all(|l| !l.exceeds), "ninguna pieza excede: {plan:?}");
        let mut req = split_request(&pieces, &plan, output.path());
        req.originals = vali_pdf_batcher_lib::merge::OriginalsMode::Move;
        if fail_a_piece_lot {
            // El archivo desaparece de otro lote: aquí se rompe el lote de la ÚLTIMA pieza con un PDF que ya no existe.
            let last = req.lots.iter_mut().find(|j| j.inputs.iter().any(|i| i.piece.is_some_and(|p| p.n == 3))).unwrap();
            last.inputs.retain(|i| i.piece.is_some());
            last.inputs[0].ranges = vec![vali_pdf_batcher_lib::engine::PageRange { from: 81, to: 200 }];
        }
        let mut results = run(e, &req);
        if !fail_a_piece_lot {
            assert!(results.iter().all(|r| r.status == LotStatus::Sealed), "{results:?}");
            // Cada pieza trae EXACTAMENTE su rango del original (texto de la primera y última página incluidos).
            let mut seen: Vec<(u32, u32)> = Vec::new();
            for r in &results {
                let t = texts(e, Path::new(r.output.as_deref().unwrap()));
                let grande: Vec<u32> = t.iter().filter_map(|s| s.strip_prefix("grande p")?.parse().ok()).collect();
                if let (Some(a), Some(b)) = (grande.first(), grande.last()) {
                    assert_eq!(grande, (*a..=*b).collect::<Vec<_>>(), "rango contiguo en {}", r.file.as_deref().unwrap());
                    seen.push((*a, *b));
                }
            }
            seen.sort();
            assert_eq!(seen, vec![(1, 40), (41, 80), (81, 120)]);
            assert_eq!(results.iter().map(|r| r.pages).sum::<u32>(), 135, "120 + 5 + 10 páginas, sin repetir ninguna");
        }
        let dir = vali_pdf_batcher_lib::originals::apply_originals(&req, &mut results);
        if fail_a_piece_lot {
            assert!(big.exists() && sha(&big) == hash, "con un lote de piezas fallido el original no se mueve");
            let outcomes: Vec<_> = results.iter().flat_map(|r| r.docs.iter()).filter(|d| d.path.ends_with("grande.pdf")).collect();
            assert!(outcomes.iter().any(|d| d.original.as_ref().is_some_and(|o| o.error.as_deref().is_some_and(|m| m.contains("faltan piezas")))), "{outcomes:?}");
        } else {
            let dir = dir.expect("se actuó sobre los originales");
            assert!(!big.exists(), "con todas las piezas selladas el original se movió");
            assert_eq!(sha(&dir.join("grande.pdf")), hash, "movido byte a byte, una sola vez");
        }
    }
}

#[test]
fn fill_real_advanced_document_lands_in_the_lot_with_its_bookmark_at_the_right_page() {
    let e = require_engines!();
    let input = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    for (n, p) in [("d1", 30), ("d2", 30), ("d3", 15), ("d4", 20)] {
        write_spec(input.path(), &format!("{n}.pdf"), &Spec::new(n, p).with_outline());
    }
    let docs = analyze(e, input.path(), &BTreeMap::new());
    let cfg = PlanConfig { fill_lookahead: 5, ..CFG };
    let plan = plan_lots(&docs, &cfg).unwrap();
    assert_eq!(plan.lots.iter().map(|l| l.pages).collect::<Vec<_>>(), vec![45, 50], "el de 15 se adelanta al primer lote");
    assert_eq!(plan.stats.advanced, 1);
    let mut req = split_request(&docs, &plan, output.path());
    req.bookmarks = true;
    let results = run(e, &req);
    assert!(results.iter().all(|r| r.status == LotStatus::Sealed), "{results:?}");
    let first = Path::new(results[0].output.as_deref().unwrap());
    let t = texts(e, first);
    assert_eq!((t.len(), t[0].as_str(), t[30].as_str()), (45, "d1 p1", "d3 p1"), "d3 empieza en la página 31 del lote");
    let q = qdf(&e.qpdf, first, None);
    assert!(q.contains("/Title (d3"), "marcador del documento adelantado");
    assert_eq!(results[0].docs.iter().map(|d| d.from_pos).collect::<Vec<_>>(), vec![None, Some(3)]);
}
