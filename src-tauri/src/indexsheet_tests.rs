use super::*;

fn sheet(n: usize) -> IndexSheet {
    IndexSheet { title: "Lote_001_p9".into(), entries: (0..n).map(|i| (format!("doc{i:03}"), i as u32 + 2)).collect(), locale: Locale::Es }
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

/// «(texto)» tal como queda en el flujo del PDF (bytes WinAnsi, con acentos).
fn lit(text: &str) -> Vec<u8> {
    [b"(".as_slice(), &pdf_string(text), b")"].concat()
}

fn count(hay: &[u8], needle: &[u8]) -> usize {
    hay.windows(needle.len()).filter(|w| *w == needle).count()
}

#[test]
fn page_count_grows_every_forty_documents_and_is_at_least_one() {
    assert_eq!([0, 1, 40, 41, 80, 81, 150].map(page_count), [1, 1, 1, 2, 2, 3, 4]);
}

#[test]
fn strings_escape_parentheses_and_backslashes() {
    assert_eq!(pdf_string(r"a(b)c\d"), br"a\(b\)c\\d".to_vec());
}

#[test]
fn strings_use_winansi_bytes_and_replace_what_does_not_exist_there() {
    assert_eq!(pdf_string("ñandú «1» é"), vec![0xF1, b'a', b'n', b'd', 0xFA, b' ', 0xAB, b'1', 0xBB, b' ', 0xE9]);
    assert_eq!(pdf_string("€ “x” –"), vec![0x80, b' ', 0x93, b'x', 0x94, b' ', 0x96]);
    assert_eq!(pdf_string("日本😀"), b"???".to_vec());
    assert_eq!(pdf_string("a\r\nb\tc"), b"a  b c".to_vec(), "los saltos de línea no rompen la línea del PDF");
}

#[test]
fn long_names_are_cut_with_an_ellipsis() {
    let long = "x".repeat(200);
    let pdf = build_pdf(&IndexSheet { title: "t".into(), entries: vec![(long, 2)], locale: Locale::Es });
    let want = format!("({}...)", "x".repeat(MAX_NAME_CHARS - 3));
    assert!(contains(&pdf, want.as_bytes()));
    assert!(!contains(&pdf, "x".repeat(MAX_NAME_CHARS + 1).as_bytes()));
}

#[test]
fn the_pdf_lists_the_title_every_document_and_its_page() {
    let pdf = build_pdf(&sheet(3));
    assert!(pdf.starts_with(b"%PDF-1.4"));
    assert!(contains(&pdf, b"(Lote_001_p9)"), "el nombre del lote");
    assert!(contains(&pdf, &lit("Índice")), "el título «Índice»");
    assert!(contains(&pdf, &lit("Documento")) && contains(&pdf, &lit("Página")), "los encabezados de columna");
    for (name, page) in &sheet(3).entries {
        assert!(contains(&pdf, format!("({name})").as_bytes()), "{name}");
        assert!(contains(&pdf, format!("({page})").as_bytes()), "página {page}");
    }
    assert!(contains(&pdf, b"/Count 1"));
}

#[test]
fn many_documents_spill_onto_more_pages() {
    assert!(contains(&build_pdf(&sheet(41)), b"/Count 2"));
    assert!(contains(&build_pdf(&sheet(100)), b"/Count 3"));
    let pdf = build_pdf(&sheet(100));
    assert!(contains(&pdf, b"(doc099)") && contains(&pdf, b"(doc040)"));
    assert!(contains(&pdf, &lit("Índice (continuación)")), "las páginas siguientes llevan «Índice (continuación)»");
    assert_eq!(count(&pdf, b"(Lote_001_p9)"), 3, "el nombre del lote se repite en cada página");
}

#[test]
fn the_xref_offsets_point_at_the_objects() {
    let pdf = build_pdf(&sheet(45));
    let tail = String::from_utf8_lossy(&pdf[pdf.len() - 40..]).into_owned();
    let start: usize = tail.rsplit("startxref
").next().unwrap().lines().next().unwrap().parse().unwrap();
    assert!(pdf[start..].starts_with(b"xref
0 "));
    // La tabla es ASCII pura; los desplazamientos son de bytes, así que se comparan sobre bytes.
    let table = String::from_utf8_lossy(&pdf[start..]).into_owned();
    let rows: Vec<&str> = table.lines().skip(2).take_while(|l| !l.starts_with("trailer")).collect();
    for (i, line) in rows.iter().enumerate().skip(1) {
        let off: usize = line[..10].parse().unwrap();
        assert!(pdf[off..].starts_with(format!("{i} 0 obj").as_bytes()), "objeto {i} en {off}");
    }
}

#[test]
fn the_following_pages_say_continued_in_the_language_of_the_sheet() {
    let en = build_pdf(&IndexSheet { locale: Locale::En, ..sheet(45) });
    assert!(contains(&en, &lit("Contents")), "el título en inglés");
    assert!(contains(&en, &lit("Contents (continued)")), "las páginas siguientes llevan «Contents (continued)»");
    assert!(contains(&en, &lit("Document")) && contains(&en, &lit("Page")), "los encabezados de columna en inglés");
    for es in ["continuaci", "Documento", "Índice"] {
        assert!(!contains(&en, &pdf_string(es)), "{es} no debe aparecer en la hoja en inglés");
    }
}
