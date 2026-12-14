//! El clasificador reconoce cada error conocido de qpdf (con los textos reales de qpdf 12.4, capturados ejecutándolo), los códigos
//! de PDFium y los de Windows (por número), y deja intacto lo que no conoce.
use super::*;
use crate::i18n::{text, Locale};
use std::collections::BTreeMap;

fn id_of(raw: &str) -> Option<&'static str> {
    qpdf_case(raw).map(|(_, id)| id)
}

/// Texto real: stderr de qpdf al fallar (el prefijo del programa varía según el nombre del ejecutable).
const P: &str = "qpdf-x86_64-pc-windows-msvc";

#[test]
fn every_known_qpdf_message_maps_to_its_stable_code() {
    let cases: &[(&str, &str, Kind)] = &[
        (&format!("{P}: enc.pdf: invalid password"), "password", Kind::Corrupt),
        (&format!("{P}: encunk.pdf (encryption dictionary, offset 186): unsupported encryption filter"), "unsupportedEncryption", Kind::Corrupt),
        ("qpdf: write error: No space left on device", "noSpace", Kind::Io),
        ("qpdf: open out.part: Read-only file system", "readOnly", Kind::Io),
        (&format!("{P}: open C:/Windows/System32/x.pdf: Permission denied"), "accessDenied", Kind::Io),
        ("qpdf: open out.part: Access is denied.", "accessDenied", Kind::Io),
        ("qpdf: open aaaa.pdf: File name too long", "nameTooLong", Kind::Io),
        (&format!("{P}: open a|b.pdf: Invalid argument"), "badName", Kind::Io),
        (&format!("{P}: open nofile.pdf: No such file or directory"), "notFound", Kind::Io),
        ("qpdf: open x.pdf: Too many open files", "tooManyOpen", Kind::Io),
        ("qpdf: read error: Input/output error", "ioDevice", Kind::Io),
        (&format!("WARNING: text.pdf: can't find PDF header\nWARNING: text.pdf: file is damaged\nWARNING: text.pdf: can't find startxref\nWARNING: text.pdf: Attempting to reconstruct cross-reference table\n{P}: text.pdf: unable to find trailer dictionary while recovering damaged file"), "notPdf", Kind::Corrupt),
        (&format!("{P}: bad_root.pdf: unable to find /Root dictionary"), "noRoot", Kind::Corrupt),
        (&format!("{P}: nopages.pdf: unable to find page tree"), "noPageTree", Kind::Corrupt),
        (&format!("WARNING: sp.pdf: Attempting to reconstruct cross-reference table
{P}: sp.pdf: root of pages tree has no /Kids array"), "noPageTree", Kind::Corrupt),
        ("ERROR: file does not contain any pages\nqpdf: errors detected", "noPageTree", Kind::Corrupt),
        (&format!("{P}: parsing numeric range for ok.pdf: error at * in numeric range *5-9: number 5 out of range"), "pageRange", Kind::Corrupt),
        ("WARNING: a.pdf (object 4 0, offset 213): unexpected EOF\nqpdf: a.pdf: unable to find trailer dictionary while recovering damaged file", "truncated", Kind::Corrupt),
        (&format!("WARNING: header_only.pdf: file is damaged\nWARNING: header_only.pdf: can't find startxref\nWARNING: header_only.pdf: Attempting to reconstruct cross-reference table\n{P}: header_only.pdf: unable to find trailer dictionary while recovering damaged file"), "unrecoverable", Kind::Corrupt),
        ("WARNING: b.pdf (offset 251): error decoding stream data for object 4 0: stream inflate: inflate: data: incorrect header check", "streamData", Kind::Corrupt),
        ("qpdf: a.pdf: object 12 0 not found in file after regenerating cross reference table", "badObject", Kind::Corrupt),
        ("WARNING: a.pdf: file is damaged\nWARNING: a.pdf: can't find startxref", "damaged", Kind::Corrupt),
        ("qpdf: a.pdf: can't find startxref", "damaged", Kind::Corrupt),
        ("qpdf: a.pdf: xref table not found", "damaged", Kind::Corrupt),
    ];
    for (raw, id, kind) in cases {
        assert_eq!(qpdf_case(raw), Some((*kind, *id)), "{raw}");
    }
}

#[test]
fn the_most_specific_case_wins_over_a_generic_damaged_file() {
    // Una contraseña mala o un disco lleno mandan sobre las advertencias de «dañado» que las preceden.
    assert_eq!(id_of("WARNING: x.pdf: file is damaged\nqpdf: x.pdf: invalid password"), Some("password"));
    assert_eq!(id_of("WARNING: x.pdf: file is damaged\nqpdf: write error: No space left on device"), Some("noSpace"));
    assert_eq!(id_of("WARNING: x.pdf: can't find PDF header\nqpdf: unable to find trailer dictionary while recovering damaged file"), Some("notPdf"));
    // Mayúsculas y minúsculas no importan.
    assert_eq!(id_of("QPDF: A.PDF: INVALID PASSWORD"), Some("password"));
}

#[test]
fn an_unknown_text_is_not_classified_and_keeps_the_raw_behaviour() {
    for raw in ["", "qpdf: algo que no conocemos", "error raro 42", "WARNING: a.pdf: Resources is missing or invalid; repairing"] {
        assert_eq!(qpdf_case(raw), None, "{raw:?}");
        assert!(qpdf_error(raw).is_none(), "{raw:?}");
    }
}

#[test]
fn a_classified_qpdf_error_carries_a_translated_code_and_the_original_text_as_technical_detail() {
    let raw = format!("WARNING: enc.pdf: x\n{P}: enc.pdf: invalid password");
    let EngineError::Corrupt(Detail::Coded(m)) = qpdf_error(&raw).unwrap() else { panic!("se esperaba un error del documento") };
    assert_eq!(m.code, "engine.tool.password");
    assert_eq!(technical_detail(&m), Some(raw.as_str()));
    assert_eq!(m.render(Locale::Es), "El PDF está protegido: la contraseña falta o no es correcta.");
    assert_eq!(m.render(Locale::En), "The PDF is protected: the password is missing or incorrect.");
    // El texto técnico no se cuela en la frase traducida.
    assert!(!m.render(Locale::Es).contains("enc.pdf"));
    let EngineError::Io(Detail::Coded(m)) = qpdf_error("qpdf: open x.pdf: Permission denied").unwrap() else { panic!("se esperaba un error de E/S") };
    assert_eq!(m.render(Locale::En), "Read or write error: access denied: there is no permission to read or write there (protected folder or read-only file).");
}

#[test]
fn the_error_message_shows_the_translation_not_the_raw_text() {
    let e = qpdf_error("qpdf: a.pdf: unable to find /Root dictionary").unwrap();
    assert_eq!(e.to_string(), "PDF dañado: falta el catálogo del documento y no se puede reparar.");
    assert_eq!(e.msg().render(Locale::En), "Damaged PDF: the document catalog is missing and cannot be repaired.");
    // Por IPC viaja el código y el original en `params.raw`.
    let ipc: serde_json::Value = serde_json::from_str(&e.msg().to_ipc(Locale::Es)).unwrap();
    assert_eq!(ipc["code"], "engine.tool.noRoot");
    assert_eq!(ipc["params"]["raw"], "qpdf: a.pdf: unable to find /Root dictionary");
}

#[test]
fn a_very_long_stderr_is_clipped_on_a_character_boundary() {
    let raw = "é".repeat(RAW_MAX); // 2 bytes por carácter: el corte cae a media letra si no se respeta
    let m = tool_msg("damaged", &raw);
    let kept = technical_detail(&m).unwrap();
    assert!(kept.ends_with('…') && kept.chars().filter(|c| *c == 'é').count() <= RAW_MAX / 2);
    assert_eq!(technical_detail(&tool_msg("damaged", "  ")), None);
}

#[test]
fn windows_errors_are_classified_by_their_number_never_by_text() {
    let table: &[(i32, Kind, &str)] = &[
        (2, Kind::Io, "notFound"),
        (3, Kind::Io, "notFound"),
        (5, Kind::Io, "accessDenied"),
        (19, Kind::Io, "readOnly"),
        (21, Kind::Io, "notReady"),
        (32, Kind::Io, "locked"),
        (33, Kind::Io, "locked"),
        (39, Kind::Io, "noSpace"),
        (112, Kind::Io, "noSpace"),
        (53, Kind::Io, "networkPath"),
        (67, Kind::Io, "networkPath"),
        (123, Kind::Io, "badName"),
        (161, Kind::Io, "badName"),
        (267, Kind::Io, "badName"),
        (206, Kind::Io, "nameTooLong"),
        (1117, Kind::Io, "ioDevice"),
    ];
    for (code, kind, id) in table {
        assert_eq!(os_case(*code), Some((*kind, *id)), "código {code}");
    }
    for unknown in [0, 1, 4, 87, 183, 999_999, -1] {
        assert_eq!(os_case(unknown), None, "código {unknown}");
    }
}

#[cfg(windows)]
#[test]
fn an_io_error_is_classified_by_raw_os_error_and_keeps_the_system_text_as_detail() {
    // 5 acceso denegado, 32 en uso, 112 disco lleno, 3 ruta no encontrada: el mensaje sale del número, no del texto.
    for (code, expected) in [(5, "engine.tool.accessDenied"), (32, "engine.detail.locked"), (112, "engine.tool.noSpace"), (3, "engine.tool.notFound")] {
        let e = io::Error::from_raw_os_error(code);
        let m = os_msg(&e).unwrap_or_else(|| panic!("código {code} sin clasificar"));
        assert_eq!(m.code, expected, "código {code}");
        assert_eq!(technical_detail(&m), Some(e.to_string().as_str()), "el texto del sistema queda como detalle técnico");
        assert!(!m.render(Locale::En).contains("os error"), "{}", m.render(Locale::En));
    }
    // El mismo texto sin número (otro tipo de error) NO se clasifica por su texto.
    assert!(os_msg(&io::Error::other("Access is denied. (os error 5)")).is_none());
    assert!(os_msg(&io::Error::new(io::ErrorKind::PermissionDenied, "denegado")).is_none());
    // Un código desconocido conserva el texto del sistema como antes.
    let unknown = io::Error::from_raw_os_error(87);
    assert_eq!(io_msg(&unknown), Msg::raw(unknown.to_string()));
    // `io_error` usa el diagnóstico propio del contexto cuando el código no se conoce, y la causa traducida cuando sí.
    assert_eq!(io_error("saveResult", &unknown), EngineError::Io(Detail::new("saveResult").with("detail", &unknown)));
    let full = io_error("saveResult", &io::Error::from_raw_os_error(112));
    assert_eq!(full.msg().render(Locale::En), "Read or write error: there is not enough space on the disk.");
    assert_eq!(full.msg().code, "engine.tool.noSpace");
}

#[cfg(windows)]
#[test]
fn a_locked_file_error_still_counts_as_a_lock_for_the_retry_logic() {
    let e = io_error("saveResult", &io::Error::from_raw_os_error(32));
    assert!(e.is_lock(), "{e:?}");
    assert!(!io_error("saveResult", &io::Error::from_raw_os_error(5)).is_lock());
}

#[test]
fn pdfium_codes_map_to_their_cases_and_a_password_is_left_to_the_engine() {
    assert_eq!(pdfium_case(1), Some((Kind::Corrupt, "pdfiumUnknown")));
    assert_eq!(pdfium_case(2), Some((Kind::Io, "pdfiumFile")));
    assert_eq!(pdfium_case(3), Some((Kind::Corrupt, "pdfiumFormat")));
    assert_eq!(pdfium_case(5), Some((Kind::Corrupt, "pdfiumSecurity")));
    assert_eq!(pdfium_case(6), Some((Kind::Corrupt, "pdfiumPage")));
    assert_eq!(pdfium_case(4), None, "la contraseña es EngineError::WrongPassword");
    assert_eq!(pdfium_case(0), None);
    assert_eq!(pdfium_case(99), None);
    assert_eq!(pdfium_raw(3), "FPDF_GetLastError = 3 (FPDF_ERR_FORMAT)");
    let e = pdfium_error(3).unwrap();
    assert_eq!(e.to_string(), "PDF dañado: el archivo no tiene un formato PDF válido.");
    let EngineError::Corrupt(Detail::Coded(m)) = e else { panic!() };
    assert_eq!(technical_detail(&m), Some("FPDF_GetLastError = 3 (FPDF_ERR_FORMAT)"));
}

#[test]
fn every_code_of_the_classifier_exists_in_both_catalogs_without_leaving_spanish_in_english() {
    let ids: Vec<&str> = QPDF_RULES.iter().map(|r| r.id).chain(["pdfiumUnknown", "pdfiumFile", "pdfiumFormat", "pdfiumSecurity", "pdfiumPage", "notReady", "networkPath", "badName", "nameTooLong", "ioDevice"]).collect();
    let spanish = |s: &str| s.chars().any(|c| "áéíóúñ¿¡«»".contains(c.to_ascii_lowercase()));
    let none = BTreeMap::new();
    for id in ids {
        let key = format!("{PREFIX}{id}");
        for l in [Locale::Es, Locale::En] {
            let t = text(l, &key, &none);
            assert_ne!(t, key, "{key} no está en el catálogo {}", l.code());
            assert!(!t.contains("$t("), "{key}: anidado sin resolver: {t}");
            assert!(!t.contains("{{"), "{key}: variable sin resolver: {t}");
        }
        assert!(!spanish(&text(Locale::En, &key, &none)), "{key} en inglés tiene español");
    }
    // El código propio de «en uso» también se traduce (lo reutilizan los errores 32 y 33).
    assert_ne!(text(Locale::En, "engine.detail.locked", &none), "engine.detail.locked");
}

// --- Qué entrada del lote nombra el error (`file`) ---

fn paths(list: &[&str]) -> Vec<std::path::PathBuf> {
    list.iter().map(std::path::PathBuf::from).collect()
}
fn named(raw: &str, list: &[&str]) -> Option<String> {
    let owned = paths(list);
    let refs: Vec<&Path> = owned.iter().map(|p| p.as_path()).collect();
    input_named_in(raw, &refs).map(|i| owned[i].file_name().unwrap().to_string_lossy().into_owned())
}

#[test]
fn the_input_named_by_the_error_is_found_among_several_by_their_real_paths() {
    let list = [r"C:\in\a1.pdf", r"C:\in\a2.pdf", r"C:\in\a3.pdf"];
    assert_eq!(named(r"qpdf: C:\in\a2.pdf: unable to find trailer dictionary", &list).as_deref(), Some("a2.pdf"));
    // Si nombra a varias, gana la primera que aparece; con barras distintas y mayúsculas también.
    assert_eq!(named("WARNING: c:/IN/A3.pdf: file is damaged\nqpdf: C:\\in\\a1.pdf: x", &list).as_deref(), Some("a3.pdf"));
    // Una ruta que es prefijo de otra no se confunde con ella.
    assert_eq!(named(r"qpdf: C:\in\a1.pdf.bak: error", &[r"C:\in\a1.pdf.bak", r"C:\in\a1.pdf"]).as_deref(), Some("a1.pdf.bak"));
}

#[test]
fn paths_with_spaces_and_accents_are_matched() {
    let list = [r"C:\Facturas de diciembre\Factura n.º 1.pdf", r"C:\Facturas de diciembre\Año ñandú é.pdf"];
    assert_eq!(named(r"qpdf: C:\Facturas de diciembre\Año ñandú é.pdf: invalid password", &list).as_deref(), Some("Año ñandú é.pdf"));
    assert_eq!(named(r"WARNING: C:\Facturas de diciembre\Factura n.º 1.pdf: file is damaged", &list).as_deref(), Some("Factura n.º 1.pdf"));
}

#[test]
fn a_long_path_with_the_verbatim_prefix_matches_the_plain_one_in_either_direction() {
    let long = format!(r"C:\{}\largo.pdf", "carpeta".repeat(40));
    assert_eq!(named(&format!(r"qpdf: \\?\{long}: unable to find /Root dictionary"), &[&long]).as_deref(), Some("largo.pdf"));
    assert_eq!(named(&format!("qpdf: {long}: x"), &[&format!(r"\\?\{long}")]).as_deref(), Some("largo.pdf"));
}

#[test]
fn no_matching_input_leaves_the_error_as_it_was() {
    assert_eq!(named("qpdf: otra.pdf: invalid password", &[r"C:\in\a1.pdf"]), None);
    assert_eq!(named("", &[r"C:\in\a1.pdf"]), None);
    assert_eq!(named("qpdf: algo", &[]), None);
    let owned = paths(&[r"C:\in\a1.pdf"]);
    let refs: Vec<&Path> = owned.iter().map(|p| p.as_path()).collect();
    let err = qpdf_error("qpdf: otra.pdf: invalid password").unwrap();
    assert_eq!(name_the_input(err.clone(), "qpdf: otra.pdf: invalid password", &refs), err);
    // Un texto crudo (sin código) tampoco cambia: ya trae la ruta.
    let raw = EngineError::Corrupt("qpdf: C:\\in\\a1.pdf: raro".into());
    assert_eq!(name_the_input(raw.clone(), "qpdf: C:\\in\\a1.pdf: raro", &refs), raw);
}

#[test]
fn the_message_carries_the_base_name_as_a_stable_parameter() {
    let owned = paths(&[r"C:\in\a1.pdf", r"C:\in\a2.pdf"]);
    let refs: Vec<&Path> = owned.iter().map(|p| p.as_path()).collect();
    let raw = r"WARNING: C:\in\a2.pdf: x
qpdf: C:\in\a2.pdf: invalid password";
    let m = name_the_input(qpdf_error(raw).unwrap(), raw, &refs).msg();
    assert_eq!(m.code, "engine.tool.password");
    assert_eq!(m.params.get(FILE).map(String::as_str), Some("a2.pdf"));
    assert_eq!(technical_detail(&m), Some(raw));
    // Solo el nombre base: nunca la ruta.
    assert!(!m.params[FILE].contains('\\'));
}
