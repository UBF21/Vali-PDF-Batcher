use super::*;
use crate::engine::MergeInput;
use crate::merge::{Conflict, Layout, LotDoc, LotJob};
use tempfile::tempdir;

/// Un documento de origen tal como lo dejó el análisis (tamaño y fecha reales).
fn source(dir: &Path, name: &str, content: &[u8]) -> MergeInput {
    fs::create_dir_all(dir).unwrap();
    let p = dir.join(name);
    fs::write(&p, content).unwrap();
    let m = fs::metadata(&p).unwrap();
    MergeInput { path: p, password: None, pages: 1, size: Some(m.len()), modified: Some(mtime_secs(&m)), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() }
}

fn req(dest: &Path, mode: OriginalsMode, lots: Vec<Vec<MergeInput>>) -> MergeRequest {
    MergeRequest {
        lots: lots
            .into_iter()
            .enumerate()
            .map(|(i, inputs)| LotJob { n: i as u32 + 1, inputs, first: String::new(), last: String::new(), folder: String::new() })
            .collect(),
        dest: dest.to_path_buf(),
        template: "L{n}".into(),
        layout: Layout::Flat,
        conflict: Conflict::Rename,
        originals: mode,
        originals_dir: String::new(),
        bookmarks: false,
        run_id: None,
        post: Default::default(),
        extras: Default::default(),
    }
}

/// Resultado de cada lote del request con su PDF «sellado» en `dest` (peso real del archivo).
fn sealed(r: &MergeRequest, status: impl Fn(u32) -> LotStatus) -> Vec<LotResult> {
    fs::create_dir_all(&r.dest).unwrap();
    r.lots
        .iter()
        .map(|l| {
            let out = r.dest.join(format!("L{}.pdf", l.n));
            fs::write(&out, format!("%PDF sellado {}", l.n)).unwrap();
            LotResult {
                n: l.n,
                file: Some(format!("L{}.pdf", l.n)),
                pages: l.inputs.len() as u32,
                bytes: fs::metadata(&out).unwrap().len(),
                status: status(l.n),
                error: None,
                output: Some(out.to_string_lossy().into_owned()),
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
                docs: l
                    .inputs
                    .iter()
                    .map(|i| LotDoc {
                        name: i.path.file_name().unwrap().to_string_lossy().into_owned(),
                        path: i.path.to_string_lossy().into_owned(),
                        piece: i.piece,
                        from_pos: None,
                        omitted: Vec::new(),
                        blank_marked: Vec::new(),
                        features: Default::default(),
                        pages: 1,
                        start_page: 1,
                        end_page: 1,
                        size: i.size,
                        sha256: None,
                        original: None,
                    })
                    .collect(),
            }
        })
        .collect()
}

fn all_sealed(_: u32) -> LotStatus {
    LotStatus::Sealed
}

#[test]
fn keep_touches_nothing_and_reports_nothing() {
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"AAA");
    let r = req(&t.path().join("out"), OriginalsMode::Keep, vec![vec![a.clone()]]);
    let mut res = sealed(&r, all_sealed);
    assert_eq!(apply_originals(&r, &mut res), None);
    assert!(a.path.exists());
    assert!(res[0].docs[0].original.is_none());
    assert!(!t.path().join("out").join("Procesados").exists());
}

#[test]
fn copy_leaves_the_original_and_makes_an_identical_copy_in_procesados() {
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"contenido A");
    let r = req(&t.path().join("out"), OriginalsMode::Copy, vec![vec![a.clone()]]);
    let mut res = sealed(&r, all_sealed);
    let dir = apply_originals(&r, &mut res).unwrap();
    assert_eq!(dir, t.path().join("out").join("Procesados"));
    assert_eq!(fs::read(&a.path).unwrap(), b"contenido A", "el original sigue intacto");
    assert_eq!(fs::read(dir.join("a.pdf")).unwrap(), b"contenido A");
    let o = res[0].docs[0].original.clone().unwrap();
    assert_eq!((o.error, o.target), (None, Some(dir.join("a.pdf").to_string_lossy().into_owned())));
}

#[test]
fn move_removes_the_source_only_after_a_verified_copy() {
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"contenido A");
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()]]);
    let mut res = sealed(&r, all_sealed);
    let dir = apply_originals(&r, &mut res).unwrap();
    assert!(!a.path.exists(), "el original ya no está en el origen");
    assert_eq!(fs::read(dir.join("a.pdf")).unwrap(), b"contenido A");
    assert!(res[0].docs[0].original.as_ref().unwrap().error.is_none());
}

#[test]
fn a_custom_folder_is_used_when_given() {
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"x");
    let mut r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a]]);
    r.originals_dir = t.path().join("Mis originales").to_string_lossy().into_owned();
    let mut res = sealed(&r, all_sealed);
    assert_eq!(apply_originals(&r, &mut res), Some(t.path().join("Mis originales")));
    assert!(t.path().join("Mis originales").join("a.pdf").exists());
}

#[test]
fn only_documents_of_sealed_lots_are_touched() {
    let t = tempdir().unwrap();
    let inp = t.path().join("in");
    let (a, b, c) = (source(&inp, "a.pdf", b"A"), source(&inp, "b.pdf", b"B"), source(&inp, "c.pdf", b"C"));
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()], vec![b.clone()], vec![c.clone()]]);
    let mut res = sealed(&r, |n| match n {
        1 => LotStatus::Sealed,
        2 => LotStatus::Failed,
        _ => LotStatus::Skipped,
    });
    apply_originals(&r, &mut res);
    assert!(!a.path.exists());
    assert!(b.path.exists() && c.path.exists(), "un lote fallido u omitido no toca sus originales");
    assert!(res[1].docs[0].original.is_none() && res[2].docs[0].original.is_none());
    assert_eq!(fs::read_dir(t.path().join("out").join("Procesados")).unwrap().count(), 1);
}

#[test]
fn nothing_sealed_means_nothing_done_and_no_folder() {
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"A");
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()]]);
    let mut res = sealed(&r, |_| LotStatus::Failed);
    assert_eq!(apply_originals(&r, &mut res), None);
    assert!(a.path.exists());
    assert!(!t.path().join("out").join("Procesados").exists());
}

#[test]
fn same_names_from_different_folders_get_a_suffix_and_never_overwrite() {
    let t = tempdir().unwrap();
    let a1 = source(&t.path().join("in1"), "factura.pdf", b"UNO");
    let a2 = source(&t.path().join("in2"), "factura.pdf", b"DOS");
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a1, a2]]);
    // Ya había uno en «Procesados» de una corrida anterior: no se pisa.
    let dir = t.path().join("out").join("Procesados");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("factura.pdf"), b"PREVIO").unwrap();
    let mut res = sealed(&r, all_sealed);
    apply_originals(&r, &mut res);
    assert_eq!(fs::read(dir.join("factura.pdf")).unwrap(), b"PREVIO");
    assert_eq!(fs::read(dir.join("factura (2).pdf")).unwrap(), b"UNO");
    assert_eq!(fs::read(dir.join("factura (3).pdf")).unwrap(), b"DOS");
}

#[test]
fn a_document_changed_since_the_analysis_is_not_touched() {
    let t = tempdir().unwrap();
    let inp = t.path().join("in");
    let (a, b) = (source(&inp, "a.pdf", b"original A"), source(&inp, "b.pdf", b"B"));
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone(), b.clone()]]);
    let mut res = sealed(&r, all_sealed);
    fs::write(&a.path, b"alguien lo edito despues").unwrap();
    apply_originals(&r, &mut res);
    assert_eq!(fs::read(&a.path).unwrap(), b"alguien lo edito despues", "no se mueve ni se toca");
    let oa = res[0].docs[0].original.clone().unwrap();
    assert!(oa.target.is_none() && oa.error.as_deref().is_some_and(|e| e.contains("a.pdf") && e.contains("cambió")), "{oa:?}");
    assert!(!b.path.exists(), "el resto del lote sigue su curso");
    assert!(!t.path().join("out").join("Procesados").join("a.pdf").exists());
}

#[test]
fn a_vanished_source_is_a_partial_failure_not_an_abort() {
    let t = tempdir().unwrap();
    let inp = t.path().join("in");
    let (a, b) = (source(&inp, "a.pdf", b"A"), source(&inp, "b.pdf", b"B"));
    let r = req(&t.path().join("out"), OriginalsMode::Copy, vec![vec![a.clone(), b]]);
    let mut res = sealed(&r, all_sealed);
    fs::remove_file(&a.path).unwrap();
    apply_originals(&r, &mut res);
    assert!(res[0].docs[0].original.as_ref().unwrap().error.is_some());
    assert!(res[0].docs[1].original.as_ref().unwrap().error.is_none());
    assert!(t.path().join("out").join("Procesados").join("b.pdf").exists());
}

#[test]
fn a_missing_or_altered_sealed_pdf_blocks_its_originals() {
    let t = tempdir().unwrap();
    let inp = t.path().join("in");
    let (a, b) = (source(&inp, "a.pdf", b"A"), source(&inp, "b.pdf", b"B"));
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()], vec![b.clone()]]);
    let mut res = sealed(&r, all_sealed);
    fs::remove_file(r.dest.join("L1.pdf")).unwrap(); // el lote 1 ya no está
    fs::write(r.dest.join("L2.pdf"), b"otro peso muy distinto").unwrap(); // el 2 cambió de peso
    apply_originals(&r, &mut res);
    assert!(a.path.exists() && b.path.exists());
    assert!(res.iter().all(|l| l.docs[0].original.as_ref().unwrap().error.as_deref().is_some_and(|e| e.contains("verificar"))));
}

#[cfg(windows)]
#[test]
fn a_source_in_use_is_copied_but_kept_and_reported() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = tempdir().unwrap();
    let a = source(&t.path().join("in"), "a.pdf", b"A");
    // Otro programa lo tiene abierto sin permitir borrarlo (FILE_SHARE_READ): se puede leer, no retirar.
    let _lock = fs::OpenOptions::new().read(true).share_mode(1).open(&a.path).unwrap();
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()]]);
    let mut res = sealed(&r, all_sealed);
    apply_originals(&r, &mut res);
    let o = res[0].docs[0].original.clone().unwrap();
    assert!(a.path.exists(), "no se perdió nada");
    assert!(o.target.is_some() && o.error.as_deref().is_some_and(|e| e.contains("no se pudo retirar")), "{o:?}");
    assert_eq!(fs::read(o.target.unwrap()).unwrap(), b"A", "la copia verificada se conserva");
}

#[test]
fn long_paths_over_260_characters_are_handled() {
    let t = tempdir().unwrap();
    let mut deep = t.path().to_path_buf();
    while deep.as_os_str().len() < 300 {
        deep.push("carpeta_con_nombre_bastante_largo");
    }
    fs::create_dir_all(long(&deep)).unwrap();
    let p = deep.join("a.pdf");
    fs::write(long(&p), b"larga").unwrap();
    let m = fs::metadata(long(&p)).unwrap();
    let a = MergeInput { path: p, password: None, pages: 1, size: Some(m.len()), modified: Some(mtime_secs(&m)), ranges: Vec::new(), piece: None, from_pos: None, blank_marked: Vec::new(), features: Default::default() };
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone()]]);
    let mut res = sealed(&r, all_sealed);
    let dir = apply_originals(&r, &mut res).unwrap();
    let o = res[0].docs[0].original.clone().unwrap();
    assert!(o.error.is_none(), "{o:?}");
    assert!(!long(&a.path).exists());
    assert_eq!(fs::read(dir.join("a.pdf")).unwrap(), b"larga");
}

#[test]
fn files_equal_detects_same_size_different_content() {
    let t = tempdir().unwrap();
    let big = |byte: u8, at: usize| {
        let mut v = vec![0u8; 200_000];
        v[at] = byte;
        v
    };
    fs::write(t.path().join("x"), big(1, 150_000)).unwrap();
    fs::write(t.path().join("y"), big(2, 150_000)).unwrap();
    fs::write(t.path().join("z"), big(1, 150_000)).unwrap();
    assert!(!files_equal(&t.path().join("x"), &t.path().join("y")).unwrap());
    assert!(files_equal(&t.path().join("x"), &t.path().join("z")).unwrap());
}

#[test]
fn old_requests_without_the_new_fields_still_deserialize() {
    let r: MergeRequest = serde_json::from_str(r#"{"lots":[],"dest":"C:/x","template":"t","layout":"flat","conflict":"rename"}"#).unwrap();
    assert_eq!((r.originals, r.originals_dir.as_str(), r.bookmarks), (OriginalsMode::Keep, "", false));
    let r: MergeRequest = serde_json::from_str(
        r#"{"lots":[],"dest":"C:/x","template":"t","layout":"flat","conflict":"rename","originals":"move","originalsDir":"D:/P","bookmarks":true}"#,
    )
    .unwrap();
    assert_eq!((r.originals, r.originals_dir.as_str(), r.bookmarks), (OriginalsMode::Move, "D:/P", true));
}

#[test]
fn a_document_excluded_from_a_sealed_lot_is_not_moved_and_the_others_are_matched_by_path() {
    let t = tempdir().unwrap();
    let dir_in = t.path().join("in");
    let a = source(&dir_in, "a.pdf", b"A");
    let b = source(&dir_in, "b.pdf", b"B");
    let c = source(&dir_in, "c.pdf", b"C");
    let r = req(&t.path().join("out"), OriginalsMode::Move, vec![vec![a.clone(), b.clone(), c.clone()]]);
    let mut res = sealed(&r, all_sealed);
    // El motor excluyó «b» del lote (cambió tras el análisis): el resultado solo lista a y c.
    res[0].docs.retain(|d| !d.path.ends_with("b.pdf"));
    let dir = apply_originals(&r, &mut res).unwrap();
    assert!(!a.path.exists() && !c.path.exists(), "los unidos se movieron");
    assert!(b.path.exists(), "el excluido se queda donde estaba");
    assert!(!dir.join("b.pdf").exists());
    assert_eq!(fs::read(dir.join("c.pdf")).unwrap(), b"C", "c no se confundió con b");
    assert_eq!(res[0].docs.len(), 2);
    assert!(res[0].docs.iter().all(|d| d.original.as_ref().is_some_and(|o| o.error.is_none())));
}

/// Un original dividido en tres piezas (una por lote) y otro documento entero.
fn split_setup(t: &Path, mode: OriginalsMode) -> (MergeRequest, MergeInput) {
    let big = source(&t.join("in"), "informe.pdf", b"CONTENIDO DEL INFORME");
    let other = source(&t.join("in"), "otro.pdf", b"OTRO");
    let piece = |n: u32, from: u32, to: u32| MergeInput {
        pages: 120,
        ranges: vec![crate::engine::PageRange { from, to }],
        piece: Some(crate::engine::PieceInfo { n, total: 3, from, to, original_pages: 120, original_size: 0 }),
        ..big.clone()
    };
    let r = req(&t.join("out"), mode, vec![vec![piece(1, 1, 40)], vec![piece(2, 41, 80), other.clone()], vec![piece(3, 81, 120)]]);
    (r, big)
}

#[test]
fn a_split_original_moves_once_and_only_when_every_piece_was_sealed() {
    let t = tempdir().unwrap();
    let (r, big) = split_setup(t.path(), OriginalsMode::Move);
    let mut res = sealed(&r, all_sealed);
    let dir = apply_originals(&r, &mut res).unwrap();
    assert!(!big.path.exists(), "con todas las piezas selladas el original se movió");
    let moved: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(moved.len(), 2, "una sola copia del original (no una por pieza) y el otro documento: {moved:?}");
    assert_eq!(fs::read(dir.join("informe.pdf")).unwrap(), b"CONTENIDO DEL INFORME");
    let targets: Vec<_> = res.iter().flat_map(|r| &r.docs).filter(|d| d.path.ends_with("informe.pdf")).map(|d| d.original.clone().unwrap().target).collect();
    assert_eq!(targets.len(), 3);
    assert!(targets.iter().all(|x| x == &targets[0] && x.is_some()), "las tres piezas apuntan al mismo destino");
}

#[test]
fn a_split_original_stays_put_when_any_piece_is_not_sealed() {
    for failed in 1..=3 {
        let t = tempdir().unwrap();
        let (r, big) = split_setup(t.path(), OriginalsMode::Move);
        let mut res = sealed(&r, |n| if n == failed { LotStatus::Failed } else { LotStatus::Sealed });
        apply_originals(&r, &mut res);
        assert!(big.path.exists(), "lote {failed} fallido: el original no se mueve");
        assert!(!t.path().join("out").join("Procesados").join("informe.pdf").exists());
        let outcomes: Vec<_> = res.iter().filter(|x| x.status == LotStatus::Sealed).flat_map(|x| &x.docs).filter(|d| d.path.ends_with("informe.pdf")).collect();
        assert_eq!(outcomes.len(), 2);
        for d in outcomes {
            let o = d.original.clone().unwrap();
            assert!(o.target.is_none());
            assert_eq!(o.error_msg.unwrap().code, "engine.originals.missingPieces");
        }
        // El documento entero de un lote sellado sí se movió.
        assert!(!t.path().join("in").join("otro.pdf").exists() || failed == 2);
    }
}

#[test]
fn a_split_original_is_not_touched_if_one_pieces_output_is_not_intact() {
    let t = tempdir().unwrap();
    let (r, big) = split_setup(t.path(), OriginalsMode::Copy);
    let mut res = sealed(&r, all_sealed);
    fs::write(t.path().join("out").join("L3.pdf"), b"cambiado").unwrap();
    apply_originals(&r, &mut res);
    assert!(big.path.exists());
    assert!(!t.path().join("out").join("Procesados").join("informe.pdf").exists());
    for d in res.iter().flat_map(|x| &x.docs).filter(|d| d.path.ends_with("informe.pdf")) {
        assert!(d.original.as_ref().unwrap().target.is_none(), "{d:?}");
    }
}
