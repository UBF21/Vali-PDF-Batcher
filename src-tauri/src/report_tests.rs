use super::*;
use crate::merge::{Conflict, Layout, LotDoc, LotJob, OriginalOutcome};
use chrono::TimeZone;
use std::fs;
use std::path::Path;

fn doc(name: &str, start: u32, end: u32) -> LotDoc {
    LotDoc {
        name: name.into(),
        path: format!(r"C:\entrada\{name}"),
        pages: end - start + 1,
        start_page: start,
        piece: None,
        from_pos: None,
        omitted: Vec::new(),
        blank_marked: Vec::new(),
        features: Default::default(),
        end_page: end,
        size: Some(1000),
        sha256: None,
        original: None,
    }
}

fn lot(n: u32, status: LotStatus, docs: Vec<LotDoc>) -> LotResult {
    LotResult {
        n,
        file: (status == LotStatus::Sealed).then(|| format!("Lote_{n:03}.pdf")),
        pages: docs.last().map_or(0, |d| d.end_page),
        bytes: 5000,
        status,
        error: None,
        output: None,
        warning: None,
        exceeds: false,
        index_pages: 0,
        part: 1,
        recut: None,
        error_msg: None,
        warning_msgs: Vec::new(),
        encrypted: false,
        verified: None,
        normalized: 0,
        docs,
    }
}

fn left(name: &str, status: DocStatus) -> LeftOut {
    LeftOut { path: format!(r"C:\pendientes\{name}"), name: name.into(), status }
}

fn now() -> chrono::DateTime<chrono::Local> {
    chrono::Local.with_ymd_and_hms(2026, 12, 8, 9, 5, 30).unwrap()
}

fn request(dest: &Path) -> MergeRequest {
    MergeRequest {
        lots: vec![LotJob { n: 1, inputs: vec![], first: String::new(), last: String::new(), folder: String::new() }],
        dest: dest.to_path_buf(),
        template: "Lote_{n:3}_p{paginas}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: OriginalsMode::Keep,
        originals_dir: String::new(),
        bookmarks: true,
        run_id: None,
        post: Default::default(),
        extras: Extras::default(),
    }
}

fn sealed_one() -> Vec<LotResult> {
    vec![lot(1, LotStatus::Sealed, vec![doc("a.pdf", 1, 2), doc("b.pdf", 3, 3)])]
}

#[test]
fn csv_quotes_every_cell_uses_semicolons_crlf_and_neutralizes_formulas() {
    let rows = vec![vec!["a".to_string(), "dice \"hola\"".into(), "=SUMA(1)".into(), "-5".into(), "ñ;x".into()], vec!["2".into(); 5]];
    assert_eq!(to_csv(&rows), "\"a\";\"dice \"\"hola\"\"\";\"'=SUMA(1)\";\"'-5\";\"ñ;x\"\r\n\"2\";\"2\";\"2\";\"2\";\"2\"");
}

#[test]
fn report_has_exactly_the_columns_of_spec_8_2_in_order() {
    assert_eq!(
        REPORT_HEADER.join(" · "),
        "lote · archivo_salida · orden_en_lote · orden_original · documento · ruta_original · paginas · pagina_inicio_en_lote · pagina_fin_en_lote · peso_bytes · sha256 · estado · nota · destino_original"
    );
    let rows = report_rows(&sealed_one(), &[]);
    assert_eq!(rows[0], REPORT_HEADER.iter().map(ToString::to_string).collect::<Vec<_>>());
    assert!(rows.iter().all(|r| r.len() == 14));
}

#[test]
fn report_has_one_row_per_document_with_its_pages_in_the_lot() {
    let rows = report_rows(&sealed_one(), &[]);
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[1], ["1", "Lote_001.pdf", "1", "1", "a.pdf", r"C:\entrada\a.pdf", "2", "1", "2", "1000", "", "Sellado", "", ""].map(String::from));
    assert_eq!(rows[2], ["1", "Lote_001.pdf", "2", "2", "b.pdf", r"C:\entrada\b.pdf", "1", "3", "3", "1000", "", "Sellado", "", ""].map(String::from));
}

#[test]
fn report_carries_sha256_and_where_the_original_went() {
    let mut res = sealed_one();
    res[0].docs[0].sha256 = Some("ab".repeat(32));
    res[0].docs[0].original = Some(OriginalOutcome { target: Some(r"C:\salida\Procesados\a.pdf".into()), error: None, error_msg: None });
    res[0].docs[1].original = Some(OriginalOutcome { target: None, error: Some("está en uso".into()), error_msg: None });
    let rows = report_rows(&res, &[]);
    assert_eq!(rows[1][10], "ab".repeat(32));
    assert_eq!(rows[1][13], r"C:\salida\Procesados\a.pdf");
    assert_eq!(rows[2][10], "");
    assert_eq!(rows[2][12], "Original no movido: está en uso");
}

#[test]
fn notes_cover_exceeds_failures_and_warnings() {
    let mut ex = lot(1, LotStatus::Sealed, vec![doc("grande.pdf", 1, 90)]);
    ex.exceeds = true;
    ex.warning = Some("Se unió sin marcadores: x".into());
    let mut bad = lot(2, LotStatus::Failed, vec![doc("c.pdf", 1, 1)]);
    bad.error = Some("PDF dañado".into());
    let rows = report_rows(&[ex, bad], &[]);
    assert_eq!(rows[1][12], "excede el límite · Se unió sin marcadores: x");
    assert_eq!((rows[2][11].as_str(), rows[2][12].as_str()), ("Falló", "PDF dañado"));
    assert_eq!(rows[2][1], "", "un lote fallido no tiene archivo de salida");
}

#[test]
fn a_lot_with_an_index_sheet_says_so_in_every_row_note_and_the_pages_are_the_real_ones() {
    let mut l = lot(1, LotStatus::Sealed, vec![doc("a.pdf", 3, 4), doc("b.pdf", 5, 5)]);
    l.index_pages = 2;
    let rows = report_rows(&[l], &[]);
    assert_eq!(rows[1][12], "lleva hoja índice (páginas 1-2)");
    assert_eq!(rows[2][12], "lleva hoja índice (páginas 1-2)");
    assert_eq!((rows[1][7].as_str(), rows[1][8].as_str()), ("3", "4"), "las páginas son las del PDF resultante");
}

#[test]
fn pending_documents_appear_in_the_report_by_name_and_reason_only() {
    let rows = report_rows(&sealed_one(), &[left("p.pdf", DocStatus::NeedsPassword), left("r.pdf", DocStatus::Corrupt)]);
    assert_eq!(rows.len(), 5);
    let p = &rows[3];
    assert_eq!((p[4].as_str(), p[11].as_str(), p[12].as_str()), ("p.pdf", "Pendiente", "Protegido: no se unió"));
    assert!(p[5].is_empty() && p[13].is_empty() && p[0].is_empty(), "sin ruta ni lote");
    assert_eq!(rows[4][12], "Dañado: no se unió");
    assert!(!rows.iter().flatten().any(|c| c.contains("pendientes")), "ninguna ruta de pendientes en el reporte principal");
}

#[test]
fn pending_report_has_document_path_cause_and_detail() {
    let rows = pending_rows(&[
        left("a.pdf", DocStatus::NeedsPassword),
        left("b.pdf", DocStatus::WrongPassword),
        left("c.pdf", DocStatus::Corrupt),
        left("d.pdf", DocStatus::Unreadable),
        left("e.pdf", DocStatus::ZeroPages),
    ]);
    assert_eq!(rows[0], ["documento", "ruta", "causa", "detalle"].map(String::from));
    assert_eq!(rows.len(), 6);
    assert_eq!(&rows[1][..3], ["a.pdf", r"C:\pendientes\a.pdf", "Necesita contraseña"].map(String::from));
    let causes: Vec<&str> = rows[1..].iter().map(|r| r[2].as_str()).collect();
    assert_eq!(causes, ["Necesita contraseña", "Contraseña incorrecta", "Dañado", "No se pudo abrir", "0 páginas"]);
    assert!(rows[1..].iter().all(|r| r.len() == 4 && !r[3].is_empty()), "cada fila trae su detalle");
}

#[test]
fn summary_lists_totals_time_rules_and_the_app_version() {
    let mut req = request(Path::new(r"C:\salida"));
    req.originals = OriginalsMode::Move;
    req.extras = Extras {
        hashes: true,
        metadata: true,
        left_out: vec![left("p.pdf", DocStatus::Corrupt)],
        rules: Rules { max_pages: Some(50), max_bytes: Some(10 * 1048576), slack_percent: 5, order: "name".into(), descending: true, ..Rules::default() },
        ..Extras::default()
    };
    let mut res = sealed_one();
    res.push(lot(2, LotStatus::Failed, vec![doc("z.pdf", 1, 1)]));
    let rows = summary_rows(&req, &res, Duration::from_millis(12_340), &now());
    assert_eq!(rows[0], ["campo", "valor"].map(String::from));
    let get = |k: &str| rows.iter().find(|r| r[0] == k).unwrap_or_else(|| panic!("falta {k}: {rows:?}"))[1].clone();
    assert_eq!(get("version_app"), env!("CARGO_PKG_VERSION"));
    assert_eq!((get("fecha").as_str(), get("hora").as_str()), ("2026-12-08", "09:05"));
    assert_eq!((get("lotes_sellados").as_str(), get("lotes_fallidos").as_str(), get("lotes_omitidos").as_str()), ("1", "1", "0"));
    assert_eq!((get("documentos_unidos").as_str(), get("paginas_unidas").as_str(), get("pendientes_fuera").as_str()), ("2", "3", "1"));
    assert_eq!(get("tiempo_segundos"), "12,3");
    assert_eq!((get("limite_paginas").as_str(), get("limite_peso_mb").as_str(), get("holgura_porcentaje").as_str()), ("50", "10", "5"));
    assert_eq!((get("orden").as_str(), get("orden_descendente").as_str()), ("Alfabético", "sí"));
    assert_eq!((get("salida").as_str(), get("plantilla").as_str()), ("Todos en una carpeta", "Lote_{n:3}_p{paginas}"));
    assert_eq!((get("si_el_archivo_existe").as_str(), get("originales").as_str()), ("Renombrar con sufijo", "Moverlos a una carpeta"));
    assert_eq!(get("carpeta_originales"), r"C:\salida\Procesados");
    assert_eq!((get("marcadores").as_str(), get("metadatos_del_lote").as_str(), get("verificar_duplicados").as_str()), ("sí", "sí", "sí"));
    assert_eq!(get("hoja_indice"), "no");
}

#[test]
fn summary_without_limits_or_originals_says_so() {
    let rows = summary_rows(&request(Path::new(r"C:\s")), &sealed_one(), Duration::from_secs(1), &now());
    let get = |k: &str| rows.iter().find(|r| r[0] == k).unwrap()[1].clone();
    assert_eq!((get("limite_paginas").as_str(), get("limite_peso_mb").as_str()), ("sin límite", "sin límite"));
    assert_eq!((get("originales").as_str(), get("carpeta_originales").as_str()), ("Dejarlos donde están", ""));
    assert_eq!((get("orden").as_str(), get("orden_descendente").as_str()), ("Natural", "no"));
}

fn names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    v.sort();
    v
}

#[test]
fn writes_the_report_with_bom_into_the_destination() {
    let t = tempfile::tempdir().unwrap();
    let r = write_reports(&request(t.path()), &sealed_one(), Duration::from_secs(1), &now()).expect("hay un lote sellado");
    assert!(r.errors.is_empty(), "{r:?}");
    assert_eq!(names(t.path()), ["Reporte_2026-12-08_09-05.csv"]);
    assert_eq!(r.files, vec![ReportFile { kind: ReportKind::Report, path: t.path().join("Reporte_2026-12-08_09-05.csv").to_string_lossy().into_owned() }]);
    assert_eq!(r.dir, t.path().to_string_lossy());
    let bytes = fs::read(t.path().join("Reporte_2026-12-08_09-05.csv")).unwrap();
    assert_eq!(&bytes[..3], [0xEF, 0xBB, 0xBF], "BOM UTF-8");
    let text = String::from_utf8(bytes[3..].to_vec()).unwrap();
    assert_eq!(text, to_csv(&report_rows(&sealed_one(), &[])));
}

#[test]
fn a_second_report_with_the_same_name_never_overwrites_the_first() {
    let t = tempfile::tempdir().unwrap();
    fs::write(t.path().join("Reporte_2026-12-08_09-05.csv"), "anterior").unwrap();
    let r = write_reports(&request(t.path()), &sealed_one(), Duration::ZERO, &now()).unwrap();
    assert!(r.errors.is_empty());
    assert_eq!(fs::read_to_string(t.path().join("Reporte_2026-12-08_09-05.csv")).unwrap(), "anterior");
    assert!(t.path().join("Reporte_2026-12-08_09-05 (2).csv").is_file());
}

#[test]
fn pending_and_summary_files_are_written_only_when_they_apply() {
    let t = tempfile::tempdir().unwrap();
    write_reports(&request(t.path()), &sealed_one(), Duration::ZERO, &now()).unwrap();
    assert_eq!(names(t.path()), ["Reporte_2026-12-08_09-05.csv"], "sin pendientes ni resumen solo hay reporte");

    let t = tempfile::tempdir().unwrap();
    let mut req = request(t.path());
    req.extras.left_out = vec![left("p.pdf", DocStatus::NeedsPassword)];
    req.extras.summary = true;
    let r = write_reports(&req, &sealed_one(), Duration::ZERO, &now()).unwrap();
    assert_eq!(names(t.path()), ["Pendientes_2026-12-08_09-05.csv", "Reporte_2026-12-08_09-05.csv", "Resumen_2026-12-08_09-05.csv"]);
    let kinds: Vec<ReportKind> = r.files.iter().map(|f| f.kind).collect();
    assert_eq!(kinds, [ReportKind::Report, ReportKind::Pending, ReportKind::Summary]);
    let pending = fs::read_to_string(t.path().join("Pendientes_2026-12-08_09-05.csv")).unwrap();
    assert!(pending.contains(r"C:\pendientes\p.pdf") && pending.contains("Necesita contraseña"), "{pending}");
}

#[test]
fn no_sealed_lot_means_no_files() {
    let t = tempfile::tempdir().unwrap();
    let mut req = request(t.path());
    req.extras.left_out = vec![left("p.pdf", DocStatus::Corrupt)];
    let failed = vec![lot(1, LotStatus::Failed, vec![doc("a.pdf", 1, 1)]), lot(2, LotStatus::Skipped, vec![doc("b.pdf", 1, 1)])];
    assert!(write_reports(&req, &failed, Duration::ZERO, &now()).is_none());
    assert!(write_reports(&req, &[], Duration::ZERO, &now()).is_none());
    assert!(names(t.path()).is_empty());
}

#[test]
fn a_write_failure_is_a_warning_not_a_panic() {
    let t = tempfile::tempdir().unwrap();
    // La carpeta de destino no existe: ninguna escritura es posible.
    let req = request(&t.path().join("no-existe").join("aun-menos"));
    let r = write_reports(&req, &sealed_one(), Duration::ZERO, &now()).expect("informa igualmente");
    assert!(r.files.is_empty());
    assert_eq!(r.errors.len(), 1, "{r:?}");
    assert!(r.errors[0].contains("Reporte_2026-12-08_09-05.csv"), "{}", r.errors[0]);
}

#[test]
fn a_file_that_cannot_be_created_is_a_warning_and_the_other_files_still_go() {
    let t = tempfile::tempdir().unwrap();
    fs::create_dir(t.path().join("Reporte_2026-12-08_09-05.csv")).unwrap();
    let mut req = request(t.path());
    req.extras.summary = true;
    let r = write_reports(&req, &sealed_one(), Duration::ZERO, &now()).unwrap();
    // En Windows crear un archivo con el nombre de una carpeta es «acceso denegado»: el reporte no se escribe...
    assert_eq!(r.errors.len(), 1, "{r:?}");
    assert!(r.errors[0].contains("Reporte_2026-12-08_09-05.csv"), "{}", r.errors[0]);
    // ...pero el resumen sí.
    assert_eq!(r.files.iter().map(|f| f.kind).collect::<Vec<_>>(), [ReportKind::Summary]);
    assert!(t.path().join("Resumen_2026-12-08_09-05.csv").is_file());
}

#[test]
fn hashes_are_computed_for_every_document_and_missing_files_stay_empty() {
    let t = tempfile::tempdir().unwrap();
    let a = t.path().join("a.pdf");
    fs::write(&a, b"abc").unwrap();
    let mut d = doc("a.pdf", 1, 1);
    d.path = a.to_string_lossy().into_owned();
    let mut gone = doc("falta.pdf", 2, 2);
    gone.path = t.path().join("falta.pdf").to_string_lossy().into_owned();
    let mut res = vec![lot(1, LotStatus::Sealed, vec![d, gone])];
    attach_hashes(&mut res);
    assert_eq!(res[0].docs[0].sha256.as_deref(), Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
    assert_eq!(res[0].docs[1].sha256, None);
}

// ---------------------------------------------------------------------------------------------
// Re-corte por peso real e idioma
// ---------------------------------------------------------------------------------------------

use crate::i18n::Locale;
use crate::merge::RecutInfo;

fn recut_pair() -> Vec<LotResult> {
    let info = |head: bool| RecutInfo { first_bytes: 11_953_766, limit_bytes: 10_485_760, attempts: 1, head, parts: 2 };
    let mut a = lot(3, LotStatus::Sealed, vec![doc("a.pdf", 1, 2), doc("b.pdf", 3, 4)]);
    a.file = Some("Lote_003_p4.pdf".into());
    a.bytes = 9_500_000;
    a.recut = Some(info(true));
    let mut b = lot(3, LotStatus::Sealed, vec![doc("c.pdf", 1, 1)]);
    b.part = 2;
    b.file = Some("Lote_003b_p1.pdf".into());
    b.bytes = 2_400_000;
    b.recut = Some(info(false));
    vec![a, b]
}

#[test]
fn the_parts_of_a_recut_lot_are_numbered_with_a_letter_in_the_lot_column() {
    let rows = report_rows(&recut_pair(), &[]);
    assert_eq!(rows.iter().skip(1).map(|r| r[0].as_str()).collect::<Vec<_>>(), ["3", "3", "3b"]);
    assert_eq!(rows[3][1], "Lote_003b_p1.pdf");
}

#[test]
fn a_recut_lot_explains_itself_in_the_note_of_every_row_without_marking_it_as_a_warning() {
    let rows = report_rows(&recut_pair(), &[]);
    assert_eq!(rows[1][12], "re-cortado por peso: lote 3 → 3 y 3b (primer intento 11,4 MB > límite 10,0 MB; esta parte 9,1 MB)");
    assert_eq!(rows[3][12], "re-cortado por peso: lote 3 → 3 y 3b (primer intento 11,4 MB > límite 10,0 MB; esta parte 2,3 MB)");
    assert!(rows.iter().skip(1).all(|r| r[11] == "Sellado"), "un re-corte exitoso no cambia el estado");
}

#[test]
fn the_recut_note_goes_before_any_warning_of_the_lot() {
    let mut rs = recut_pair();
    rs[0].warning = Some("Se unió sin marcadores: x".into());
    let rows = report_rows(&rs, &[]);
    assert!(rows[1][12].starts_with("re-cortado por peso: ") && rows[1][12].ends_with(" · Se unió sin marcadores: x"), "{}", rows[1][12]);
}

#[test]
fn the_summary_counts_recut_lots_and_extra_parts() {
    let mut req = request(Path::new(r"C:\s"));
    req.extras.rules.max_bytes = Some(10 * 1048576);
    let rows = summary_rows(&req, &recut_pair(), Duration::from_secs(1), &now());
    let get = |k: &str| rows.iter().find(|r| r[0] == k).unwrap_or_else(|| panic!("falta {k}"))[1].clone();
    assert_eq!((get("lotes_recortados").as_str(), get("partes_extra").as_str(), get("recorte_por_peso").as_str()), ("1", "1", "sí"));
    assert_eq!(get("lotes_sellados"), "2");
    req.extras.rules.recut_by_weight = false;
    let off = summary_rows(&req, &recut_pair(), Duration::from_secs(1), &now());
    assert_eq!(off.iter().find(|r| r[0] == "recorte_por_peso").unwrap()[1], "no");
}

#[test]
fn the_english_report_keeps_the_columns_and_translates_the_values() {
    let rows = report_rows_l(Locale::En, &recut_pair(), &[left("p.pdf", DocStatus::NeedsPassword)]);
    assert_eq!(rows[0], REPORT_HEADER.iter().map(ToString::to_string).collect::<Vec<_>>(), "las columnas no cambian con el idioma");
    assert_eq!(rows[1][11], "Sealed");
    assert_eq!(rows[1][12], "re-cut by weight: batch 3 → 3 and 3b (first attempt 11.4 MB > limit 10.0 MB; this part 9.1 MB)");
    let p = rows.last().unwrap();
    assert_eq!((p[11].as_str(), p[12].as_str()), ("Pending", "Protected: not merged"));
    let pending = pending_rows_l(Locale::En, &[left("a.pdf", DocStatus::NeedsPassword)]);
    assert_eq!(pending[0], PENDING_HEADER.iter().map(ToString::to_string).collect::<Vec<_>>());
    assert_eq!(pending[1][2], "Needs a password");
}

#[test]
fn the_english_csv_uses_commas_and_decimal_points_and_spanish_keeps_semicolons() {
    let rows = vec![vec!["a".to_string(), "1,5".into(), "=x".into()]];
    assert_eq!(to_csv_l(Locale::En, &rows), "\"a\",\"1,5\",\"'=x\"");
    assert_eq!(to_csv_l(Locale::Es, &rows), "\"a\";\"1,5\";\"'=x\"");
    let mut req = request(Path::new(r"C:\s"));
    req.extras.rules.max_bytes = Some(10 * 1048576 + 524288);
    let en = summary_rows_l(Locale::En, &req, &sealed_one(), Duration::from_millis(12_340), &now());
    let get = |k: &str| en.iter().find(|r| r[0] == k).unwrap()[1].clone();
    assert_eq!((get("tiempo_segundos").as_str(), get("limite_peso_mb").as_str()), ("12.3", "10.5"));
    assert_eq!((get("orden").as_str(), get("limite_paginas").as_str(), get("marcadores").as_str()), ("Natural", "no limit", "yes"));
    assert_eq!(get("salida"), "All in one folder");
}

#[test]
fn the_report_file_follows_the_language_of_the_request() {
    let t = tempfile::tempdir().unwrap();
    let mut req = request(t.path());
    req.extras.locale = "en".into();
    let r = write_reports(&req, &recut_pair(), Duration::from_secs(1), &now()).unwrap();
    let text = fs::read_to_string(&r.files[0].path).unwrap();
    assert!(text.starts_with('\u{FEFF}') && text.contains("\"lote\",\"archivo_salida\"") && text.contains("\"Sealed\""), "{text}");
    assert!(r.files[0].path.contains("Reporte_2026-12-08_09-05"), "el prefijo no depende del idioma: {}", r.files[0].path);
}

fn piece_doc(name: &str, n: u32, from: u32, to: u32) -> LotDoc {
    LotDoc {
        piece: Some(crate::engine::PieceInfo { n, total: 3, from, to, original_pages: 120, original_size: 0 }),
        path: r"C:\entrada\informe.pdf".into(),
        ..doc(name, 1, to - from + 1)
    }
}

#[test]
fn a_piece_row_carries_its_name_pages_and_the_piece_note_and_the_pages_add_up_to_the_original() {
    let res = vec![
        lot(1, LotStatus::Sealed, vec![piece_doc("informe_parte1.pdf", 1, 1, 40)]),
        lot(2, LotStatus::Sealed, vec![piece_doc("informe_parte2.pdf", 2, 41, 80)]),
        lot(3, LotStatus::Sealed, vec![piece_doc("informe_parte3.pdf", 3, 81, 120)]),
    ];
    let rows = report_rows(&res, &[]);
    assert_eq!(rows[2][4], "informe_parte2.pdf");
    assert_eq!(rows[2][5], r"C:\entrada\informe.pdf", "la ruta es la del original");
    assert_eq!(rows[2][12], "pieza 2/3 de un documento dividido (págs 41–80 del original)");
    assert_eq!(rows[1..].iter().map(|r| r[6].parse::<u32>().unwrap()).sum::<u32>(), 120);
    let en = report_rows_l(Locale::En, &res, &[]);
    assert_eq!(en[3][12], "piece 3/3 of a split document (pages 81–120 of the original)");
}

#[test]
fn a_piece_whose_siblings_were_not_sealed_says_the_original_was_not_moved() {
    let mut res = vec![lot(1, LotStatus::Sealed, vec![piece_doc("informe_parte1.pdf", 1, 1, 40)])];
    let msg = Msg::new("engine.originals.missingPieces");
    res[0].docs[0].original = Some(OriginalOutcome { target: None, error: Some(msg.render(Locale::Es)), error_msg: Some(msg) });
    let row = &report_rows(&res, &[])[1];
    assert_eq!(row[13], "no se movió: faltan piezas");
    assert!(!row[12].contains("Original no movido"), "no es un fallo de este documento: {}", row[12]);
}

#[test]
fn an_advanced_document_reports_its_original_position_and_the_rest_keep_theirs() {
    // Lista original [A, B, C, D]; el plan puso C en el lote 1: [A, C] y [B, D].
    let mut c = doc("c.pdf", 3, 3);
    c.from_pos = Some(3);
    let res = vec![
        lot(1, LotStatus::Sealed, vec![doc("a.pdf", 1, 2), c]),
        lot(2, LotStatus::Sealed, vec![doc("b.pdf", 1, 2), doc("d.pdf", 3, 4)]),
    ];
    let rows = report_rows(&res, &[]);
    let by_name = |n: &str| rows.iter().find(|r| r[4] == n).unwrap().clone();
    assert_eq!((by_name("a.pdf")[2].as_str(), by_name("a.pdf")[3].as_str()), ("1", "1"));
    assert_eq!((by_name("c.pdf")[2].as_str(), by_name("c.pdf")[3].as_str()), ("2", "3"), "orden_en_lote 2, orden_original 3");
    assert_eq!(by_name("c.pdf")[12], "adelantado desde #3");
    assert_eq!(by_name("b.pdf")[3], "2");
    assert_eq!(by_name("d.pdf")[3], "4");
    assert_eq!(by_name("a.pdf")[12], "");
    assert_eq!(report_rows_l(Locale::En, &res, &[])[2][12], "moved ahead from #3");
}

#[test]
fn without_advanced_documents_the_original_order_is_the_running_order_as_before() {
    let res = vec![lot(1, LotStatus::Sealed, vec![doc("a.pdf", 1, 2), doc("b.pdf", 3, 3)]), lot(2, LotStatus::Sealed, vec![doc("c.pdf", 1, 1)])];
    assert_eq!(report_rows(&res, &[]).iter().skip(1).map(|r| r[3].clone()).collect::<Vec<_>>(), vec!["1", "2", "3"]);
}

#[test]
fn the_summary_lists_the_lookahead_and_the_split_rules() {
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path());
    let rows = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    let get = |rows: &Vec<Vec<String>>, k: &str| rows.iter().find(|x| x[0] == k).unwrap()[1].clone();
    assert_eq!((get(&rows, "optimizar_relleno").as_str(), get(&rows, "dividir_documentos").as_str()), ("no", "no"));
    r.extras.rules.fill_lookahead = 5;
    r.extras.rules.split_oversized = true;
    let rows = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    assert_eq!((get(&rows, "optimizar_relleno").as_str(), get(&rows, "dividir_documentos").as_str()), ("sí (k = 5)", "sí"));
}

#[test]
fn the_summary_lists_the_blank_pages_rule_only_when_it_is_on() {
    let get = |rows: &Vec<Vec<String>>, k: &str| rows.iter().find(|x| x[0] == k).unwrap()[1].clone();
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path());
    let off = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    assert!(off.iter().all(|row| row[0] != "paginas_en_blanco" && row[0] != "paginas_omitidas"));
    r.extras.rules.blank_action = "omit".into();
    let mut res = sealed_one();
    res[0].docs[0].omitted = vec![2, 5];
    let on = summary_rows_l(Locale::Es, &r, &res, Duration::from_secs(1), &now());
    assert_eq!(get(&on, "paginas_en_blanco"), "omitirlas en la unión");
    assert_eq!(get(&on, "paginas_omitidas"), "2");
    r.extras.rules.blank_action = "mark".into();
    assert_eq!(get(&summary_rows_l(Locale::En, &r, &res, Duration::from_secs(1), &now()), "paginas_en_blanco"), "only mark them");
}

#[test]
fn the_verification_column_appears_only_when_a_level_above_quick_was_used() {
    use crate::verify::Verified;
    let quick = report_rows_l(Locale::Es, &sealed_one(), &[]);
    assert!(!quick[0].contains(&"verificacion".to_owned()), "con el nivel rápido el reporte es el de siempre");
    let mut res = sealed_one();
    res[0].verified = Some(Verified::Standard);
    let mut failed = lot(2, LotStatus::Failed, vec![doc("z.pdf", 1, 1)]);
    failed.verified = Some(Verified::Failed);
    failed.error = Some("estructura dañada".into());
    res.push(failed);
    let rows = report_rows_l(Locale::Es, &res, &[]);
    let col = rows[0].iter().position(|c| c == "verificacion").expect("columna verificacion");
    assert_eq!(col, rows[0].len() - 1, "va al final");
    assert_eq!(rows[1][col], "estandar");
    assert_eq!(rows.last().unwrap()[col], "fallo: estructura dañada");
    res[0].verified = Some(Verified::Full);
    assert_eq!(report_rows_l(Locale::En, &res, &[])[1][col], "completa", "el valor es estable en cualquier idioma");
}

#[test]
fn the_summary_says_the_output_was_encrypted_and_how_it_was_verified_without_any_key() {
    use crate::verify::Verified;
    let get = |rows: &Vec<Vec<String>>, k: &str| rows.iter().find(|x| x[0] == k).map(|x| x[1].clone());
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path());
    let plain = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    assert!(get(&plain, "cifrado_salida").is_none() && get(&plain, "verificacion").is_none());
    r.post.encrypt = Some(crate::engine::EncryptSpec { user: Some("clave-e2e".into()), owner: Some("otra-e2e".into()), print: true, copy: false, modify: false, annotate: false, assemble: false });
    r.post.verify = crate::engine::VerifyLevel::Standard;
    let mut res = sealed_one();
    res[0].encrypted = true;
    res[0].verified = Some(Verified::Standard);
    let rows = summary_rows_l(Locale::Es, &r, &res, Duration::from_secs(1), &now());
    assert_eq!(get(&rows, "cifrado_salida").as_deref(), Some("sí (AES-256)"));
    assert_eq!(get(&rows, "verificacion").as_deref(), Some("estándar (1 de 1 lotes)"));
    let all = format!("{rows:?} {:?}", report_rows_l(Locale::Es, &res, &[]));
    assert!(!all.contains("clave-e2e") && !all.contains("otra-e2e"));
    assert_eq!(get(&summary_rows_l(Locale::En, &r, &res, Duration::from_secs(1), &now()), "cifrado_salida").as_deref(), Some("yes (AES-256)"));
}

#[test]
fn the_report_notes_how_many_pages_were_normalized_only_when_there_were_some() {
    let off = report_rows(&sealed_one(), &[]);
    assert!(off.iter().skip(1).all(|r| !r[12].contains("normalizado")), "sin la función, la nota es la de siempre");
    let mut res = sealed_one();
    res[0].normalized = 3;
    let note = Msg::new("engine.report.normalized").with("count", 3).render(Locale::Es);
    assert!(note.contains('3'), "{note}");
    let rows = report_rows_l(Locale::Es, &res, &[]);
    assert!(rows.iter().skip(1).all(|r| r[12].contains(&note)), "{rows:?}");
    let en = Msg::new("engine.report.normalized").with("count", 3).render(Locale::En);
    assert!(report_rows_l(Locale::En, &res, &[])[1][12].contains(&en));
    assert_ne!(en, note, "cada idioma lleva su texto");
    // Va junto a la nota de la hoja índice y antes del aviso, separados por « · ».
    res[0].index_pages = 1;
    res[0].warning = Some("aviso".into());
    let joined = &report_rows_l(Locale::Es, &res, &[])[1][12];
    assert!(joined.find(&note) < joined.find("aviso") && joined.contains(" · "), "{joined}");
}

#[test]
fn the_summary_says_which_size_was_asked_for_in_each_language_and_only_when_asked() {
    use crate::engine::{FitMode, NormalizeSpec, PageTarget};
    let get = |rows: &Vec<Vec<String>>, k: &str| rows.iter().find(|x| x[0] == k).map(|x| x[1].clone());
    let t = tempfile::tempdir().unwrap();
    let mut r = request(t.path());
    let plain = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    assert!(get(&plain, "tamano_pagina").is_none(), "apagado: el resumen es el de siempre");
    r.post.normalize = Some(NormalizeSpec { target: PageTarget::A4, mode: FitMode::Fit, keep_orientation: true });
    let rows = summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now());
    assert_eq!(get(&rows, "tamano_pagina").as_deref(), Some("A4 (ajustar)"));
    r.post.normalize = Some(NormalizeSpec { target: PageTarget::Letter, mode: FitMode::Fill, keep_orientation: false });
    assert_eq!(get(&summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now()), "tamano_pagina").as_deref(), Some("Carta (rellenar, forzar vertical)"));
    assert_eq!(get(&summary_rows_l(Locale::En, &r, &sealed_one(), Duration::from_secs(1), &now()), "tamano_pagina").as_deref(), Some("Letter (fill, force portrait)"));
    r.post.normalize = Some(NormalizeSpec { target: PageTarget::First, mode: FitMode::Fit, keep_orientation: true });
    assert_eq!(get(&summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now()), "tamano_pagina").as_deref(), Some("la de la primera página del lote (ajustar)"));
    r.post.normalize = Some(NormalizeSpec { target: PageTarget::Custom { w: 300.0, h: 400.5 }, mode: FitMode::Fit, keep_orientation: true });
    assert_eq!(get(&summary_rows_l(Locale::Es, &r, &sealed_one(), Duration::from_secs(1), &now()), "tamano_pagina").as_deref(), Some("300 × 400.5 pt (ajustar)"));
}

#[test]
fn a_retry_writes_its_own_report_next_to_the_original_and_never_rewrites_it() {
    let t = tempfile::tempdir().unwrap();
    let first = write_reports(&request(t.path()), &sealed_one(), Duration::ZERO, &now()).unwrap();
    let original = fs::read(&first.files[0].path).unwrap();
    assert!(first.files[0].path.ends_with("Reporte_2026-12-08_09-05.csv"));

    let mut req = request(t.path());
    // El reintento ocurre horas después, pero el reporte lleva el reloj de la corrida original y el sufijo del intento.
    let later = chrono::Local.with_ymd_and_hms(2026, 12, 8, 17, 40, 0).unwrap();
    req.extras.retry = Some(RetryInfo { of: "corrida".into(), attempt: 1, total_lots: 3, stamp: now().to_rfc3339() });
    let again = write_reports(&req, &[lot(2, LotStatus::Sealed, vec![doc("c.pdf", 1, 4)])], Duration::ZERO, &later).unwrap();
    assert!(again.files[0].path.ends_with("Reporte_2026-12-08_09-05_reintento1.csv"), "{:?}", again.files);
    assert_eq!(fs::read(&first.files[0].path).unwrap(), original, "el reporte original no se reescribe");
    let rows = report_rows(&[lot(2, LotStatus::Sealed, vec![doc("c.pdf", 1, 4)])], &[]);
    assert_eq!((rows.len(), rows[1][0].as_str()), (2, "2"), "solo el lote reintentado, con su número");
}

#[test]
fn the_retry_attempt_is_part_of_the_file_name_and_the_summary_names_it() {
    let t = tempfile::tempdir().unwrap();
    let mut req = request(t.path());
    req.extras.summary = true;
    req.extras.retry = Some(RetryInfo { of: "corrida".into(), attempt: 3, total_lots: 0, stamp: String::new() });
    let r = write_reports(&req, &sealed_one(), Duration::ZERO, &now()).unwrap();
    let names: Vec<String> = r.files.iter().map(|f| Path::new(&f.path).file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert_eq!(names, ["Reporte_2026-12-08_09-05_reintento3.csv", "Resumen_2026-12-08_09-05_reintento3.csv"], "sin reloj original usa el de ahora");
    let get = |req: &MergeRequest, l: Locale, k: &str| summary_rows_l(l, req, &sealed_one(), Duration::ZERO, &now()).into_iter().find(|x| x[0] == k).map(|x| x[1].clone());
    assert_eq!(get(&req, Locale::Es, "reintento").as_deref(), Some("reintento 3"));
    assert_eq!(get(&req, Locale::En, "reintento").as_deref(), Some("retry 3"));
    req.extras.retry = None;
    assert!(get(&req, Locale::Es, "reintento").is_none(), "sin reintento el resumen es el de siempre");
}

#[test]
fn a_signed_xfa_or_layered_document_says_what_the_union_lost_without_changing_the_columns() {
    use crate::engine::DocFeatures;
    let with = |name: &str, f: DocFeatures| LotDoc { features: f, ..doc(name, 1, 1) };
    let all = DocFeatures { signed: true, xfa: true, layers: true };
    let res = vec![lot(1, LotStatus::Sealed, vec![with("firmado.pdf", DocFeatures { signed: true, ..Default::default() }), with("todo.pdf", all), doc("normal.pdf", 1, 1)])];
    let rows = report_rows(&res, &[]);
    assert_eq!(rows[0], strings(REPORT_HEADER), "la cabecera del spec §8.2 no cambia: el aviso va en `nota`");
    assert_eq!(rows[1][12], "firma digital invalidada al unir");
    assert_eq!(rows[2][12], "firma digital invalidada al unir · formulario XFA descartado al unir · capas perdidas al unir (las ocultas pasan a verse)");
    assert_eq!(rows[3][12], "", "un PDF normal no lleva nota");
    let en = report_rows_l(Locale::En, &res, &[]);
    assert_eq!(en[2][12], "digital signature invalidated by merging · XFA form dropped by merging · layers lost by merging (hidden ones become visible)");
    // Un lote que no se unió no perdió nada.
    let failed = vec![lot(2, LotStatus::Failed, vec![with("firmado.pdf", all)])];
    assert!(!report_rows(&failed, &[])[1][12].contains("firma"));
}
