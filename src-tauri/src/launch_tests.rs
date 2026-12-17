//! Pruebas de `launch.rs`: separación de argumentos, validación de rutas (tabla de rechazos de la spec E §4), tope, fusión y agrupado.
use super::*;
use std::collections::BTreeMap;

fn os(items: &[&str]) -> Vec<OsString> {
    items.iter().map(OsString::from).collect()
}

fn one(path: &str) -> LaunchRequest {
    validate(parse_args(&os(&[path])))
}

fn reason_of(path: &str) -> Option<Reason> {
    let r = one(path);
    assert!(r.paths.is_empty(), "{path} no debía entrar");
    r.ignored.first().map(|i| i.reason)
}

fn pdf(dir: &Path, name: &str) -> PathBuf {
    let f = dir.join(name);
    std::fs::write(&f, b"%PDF-1.4\n%%EOF\n").unwrap();
    f
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[test]
fn paths_and_options_are_separated_and_values_keep_their_spaces() {
    let p = parse_args(&os(&[r"C:\Mis docs\a b.pdf", "--dest", r"D:\Sal ida", "--profile", " Facturas ", "rel.pdf"]));
    assert_eq!(p.paths, os(&[r"C:\Mis docs\a b.pdf", "rel.pdf"]));
    assert_eq!(p.dest, Some(OsString::from(r"D:\Sal ida")));
    assert_eq!(p.profile.as_deref(), Some("Facturas"));
    assert!(p.unknown.is_empty() && p.missing_value.is_empty());
}

#[test]
fn the_double_dash_ends_the_options() {
    let p = parse_args(&os(&["--", "--dest", "-x.pdf", "--"]));
    assert_eq!(p.paths, os(&["--dest", "-x.pdf", "--"]));
    assert_eq!(p.dest, None);
}

#[test]
fn unknown_options_keep_only_their_name_never_the_value() {
    let p = parse_args(&os(&["--run", "--password=secreto-e2e", "-x", "--RUN", "-"]));
    assert_eq!(p.unknown, vec!["--run", "--password", "-x", "-"]);
    let r = validate(p);
    assert!(!format!("{r:?}").contains("secreto-e2e"));
    assert!(!serde_json::to_string(&r).unwrap().contains("secreto-e2e"));
    assert_eq!(r.notices[1], Msg::new("engine.launch.unknownOption").with("option", "--password"));
}

#[test]
fn flags_without_a_value_are_reported_and_do_not_swallow_the_next_option() {
    assert_eq!(parse_args(&os(&["--dest"])).missing_value, vec!["--dest"]);
    assert_eq!(parse_args(&os(&["--profile="])).missing_value, vec!["--profile"]);
    let p = parse_args(&os(&["--dest", "--profile", "P"]));
    assert_eq!((p.missing_value, p.profile.as_deref(), p.dest), (vec!["--dest".to_owned()], Some("P"), None));
    let r = validate(parse_args(&os(&["--dest"])));
    assert_eq!(r.notices, vec![Msg::new("engine.launch.missingValue").with("option", "--dest")]);
}

#[test]
fn inline_values_case_insensitive_names_and_the_last_repeat_wins() {
    let p = parse_args(&os(&[r"--DEST=C:\o", "--Profile=x", "--profile", "y"]));
    assert_eq!((p.dest, p.profile.as_deref()), (Some(OsString::from(r"C:\o")), Some("y")));
}

#[test]
fn more_than_the_path_limit_is_counted_not_kept() {
    // Argumentos cortos: con rutas reales el tope de 32 000 caracteres llega antes; el de 5 000 rutas protege al juntar ejecuciones.
    let many: Vec<OsString> = (0..MAX_PATHS + 3).map(|_| OsString::from("x")).collect();
    let p = parse_args(&many);
    assert_eq!((p.paths.len(), p.over_limit), (MAX_PATHS, 3));
    let long = "x".repeat(15_000);
    assert_eq!(parse_args(&os(&[&long, &long, &long])).over_limit, 1, "32 000 caracteres de línea");
}

#[cfg(windows)]
#[test]
fn a_name_that_is_not_unicode_is_a_path_with_an_invalid_name() {
    use std::os::windows::ffi::OsStringExt;
    let bad = OsString::from_wide(&[0x43, 0x3A, 0x5C, 0xD800, 0x61]);
    let p = parse_args(std::slice::from_ref(&bad));
    assert_eq!(p.paths, vec![bad]);
    assert_eq!(validate(p).ignored, vec![Ignored { reason: Reason::InvalidName, count: 1 }]);
}

#[cfg(windows)]
#[test]
fn structural_rejections_never_touch_the_disk() {
    let remote = [r"\\srv\comparte\a.pdf", "//srv/comparte/a.pdf", r"\\?\UNC\srv\x\a.pdf", r"\\.\C:\a.pdf", "https://x.test/a.pdf", r"\\?\Volume{1234}\a.pdf", r"\\?\GLOBALROOT\Device\a.pdf", r"C:\x\CON", r"C:\x\nul.pdf"];
    for t in remote {
        assert_eq!(reason_of(t), Some(Reason::Remote), "{t}");
    }
    for t in ["a.pdf", r"sub\a.pdf", "C:a.pdf", r"\sin\unidad.pdf", r".\a.pdf", r"..\a.pdf"] {
        assert_eq!(reason_of(t), Some(Reason::Relative), "{t}");
    }
    for t in [r"C:\x\a.pdf:flujo", "C:\\x\na.pdf", "C:\\x\u{FFFD}.pdf"] {
        assert_eq!(reason_of(t), Some(Reason::InvalidName), "{t:?}");
    }
    // Más larga que una ruta de Windows: no cabe en la línea de órdenes (cuenta como «demasiadas») y, si llegara, el texto la rechaza.
    let too_long = format!(r"C:\{}", "a".repeat(MAX_PATH_CHARS));
    assert_eq!(reason_of(&too_long), Some(Reason::TooMany));
    assert_eq!(check_text(OsStr::new(&too_long)), Err(Reason::InvalidName));
}

#[test]
fn valid_files_and_folders_enter_once_and_the_rest_is_counted_by_reason() {
    let t = tempfile::tempdir().unwrap();
    let a = pdf(t.path(), "factura ñandú 1.pdf");
    let fake = t.path().join("falso.pdf");
    std::fs::write(&fake, b"no soy un pdf").unwrap();
    let sub = t.path().join("sub carpeta");
    std::fs::create_dir(&sub).unwrap();
    let upper = s(&a).to_uppercase();
    let args = os(&[&s(&a), &upper, &s(&sub), &s(&fake), &s(&t.path().join("no-existe.pdf")), &s(&t.path().join("*.pdf"))]);
    let r = validate(parse_args(&args));
    assert_eq!(r.paths.len(), 2, "{:?}", r.paths);
    assert!(r.paths[0].ends_with("factura ñandú 1.pdf") && r.paths[1].ends_with("sub carpeta"));
    assert!(r.paths.iter().all(|p| !p.starts_with(r"\\?\")));
    assert_eq!(r.ignored, vec![Ignored { reason: Reason::Missing, count: 2 }, Ignored { reason: Reason::NotPdf, count: 1 }]);
}

#[test]
fn a_folder_with_the_closing_quote_escaped_by_its_trailing_backslash_is_recovered() {
    let t = tempfile::tempdir().unwrap();
    let r = one(&format!("{}\"", s(t.path())));
    assert_eq!(r.paths.len(), 1, "{r:?}");
}

#[test]
fn the_destination_must_be_an_existing_or_creatable_local_folder() {
    let t = tempfile::tempdir().unwrap();
    let file = pdf(t.path(), "a.pdf");
    assert!(check_dest(t.path().as_os_str()).is_some());
    assert!(check_dest(t.path().join("nueva").as_os_str()).is_some());
    for bad in [t.path().join("x").join("y"), file, PathBuf::from(r"\\srv\x"), PathBuf::from("rel")] {
        assert_eq!(check_dest(bad.as_os_str()), None, "{bad:?}");
    }
    let r = validate(parse_args(&os(&["--dest", r"\\srv\salida"])));
    assert_eq!((r.dest, r.notices), (None, vec![Msg::new("engine.launch.destRejected").with("path", r"\\srv\salida")]));
}

#[cfg(windows)]
fn mklink_junction(link: &Path, target: &Path) -> bool {
    std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output().is_ok_and(|o| o.status.success())
}

#[cfg(windows)]
#[test]
fn a_junction_to_a_local_folder_enters_as_its_real_folder() {
    let t = tempfile::tempdir().unwrap();
    let real = t.path().join("real");
    std::fs::create_dir(&real).unwrap();
    let link = t.path().join("enlace");
    if !mklink_junction(&link, &real) {
        eprintln!("SALTADA: no se pudo crear la junction");
        return;
    }
    let r = one(&s(&link));
    assert_eq!(r.paths, vec![s(&real.canonicalize().map(pathsafe::strip_verbatim).unwrap())]);
}

#[cfg(windows)]
#[test]
fn a_link_to_a_network_share_is_rejected_without_following_it() {
    let t = tempfile::tempdir().unwrap();
    let link = t.path().join("red.pdf");
    if std::os::windows::fs::symlink_file(r"\\servidor-inexistente-e2e\comparte\a.pdf", &link).is_err() {
        eprintln!("SALTADA: sin privilegio para crear enlaces simbólicos");
        return;
    }
    assert_eq!(reason_of(&s(&link)), Some(Reason::Link));
}

#[test]
fn merge_skips_duplicates_respects_the_cap_and_keeps_the_latest_options() {
    let mut a = LaunchRequest { paths: vec![r"C:\a.pdf".into()], dest: Some(r"C:\d1".into()), ..Default::default() };
    a.ignore(Reason::Missing, 2);
    a.notices.push(Msg::new("engine.launch.unknownOption").with("option", "--x"));
    let mut b = LaunchRequest { paths: vec![r"c:\A.PDF".into(), r"C:\b.pdf".into()], dest: Some(r"C:\d2".into()), profile: Some("P".into()), ..Default::default() };
    b.ignore(Reason::Missing, 1);
    b.ignore(Reason::Remote, 1);
    b.notices.push(Msg::new("engine.launch.unknownOption").with("option", "--x"));
    a.merge(b);
    assert_eq!(a.paths, vec![r"C:\a.pdf".to_owned(), r"C:\b.pdf".to_owned()]);
    assert_eq!((a.dest.as_deref(), a.profile.as_deref(), a.notices.len()), (Some(r"C:\d2"), Some("P"), 1));
    assert_eq!(a.ignored, vec![Ignored { reason: Reason::Missing, count: 3 }, Ignored { reason: Reason::Remote, count: 1 }]);
    let mut full = LaunchRequest { paths: (0..MAX_PATHS).map(|i| format!("C:\\{i}.pdf")).collect(), ..Default::default() };
    full.merge(LaunchRequest { paths: vec![r"C:\extra.pdf".into()], ..Default::default() });
    assert_eq!((full.paths.len(), full.ignored.clone()), (MAX_PATHS, vec![Ignored { reason: Reason::TooMany, count: 1 }]));
}

#[test]
fn a_burst_of_one_hundred_launches_arms_a_single_delivery() {
    let mut c = Coalescer::default();
    let t0 = Instant::now();
    // 100 ejecuciones en 1 s (una cada 10 ms): una sola entrega, 300 ms después de la última.
    let armed = (0..100).filter(|i| c.push(os(&[&format!("C:\\{i}.pdf")]), t0 + Duration::from_millis(*i * 10))).count();
    assert_eq!(armed, 1);
    assert_eq!(c.remaining(t0 + Duration::from_millis(990)), Some(Duration::from_millis(300)));
    assert_eq!(c.remaining(t0 + Duration::from_millis(1100)), Some(Duration::from_millis(190)));
    assert_eq!(c.remaining(t0 + Duration::from_secs(5)), Some(Duration::ZERO));
    let (raw, dropped) = c.take();
    assert_eq!((raw.len(), dropped, c.remaining(t0)), (100, 0, None));
    assert!(c.push(os(&["C:\\otra.pdf"]), t0), "tras entregar, la siguiente ejecución programa otra entrega");
}

#[test]
fn a_burst_that_never_pauses_is_delivered_at_the_cap() {
    let mut c = Coalescer::default();
    let t0 = Instant::now();
    for i in 0..40 {
        c.push(os(&["C:\\a.pdf"]), t0 + Duration::from_millis(i * 100));
    }
    // Llegan cada 100 ms durante 4 s: sin el tope nunca habría 300 ms de calma.
    assert_eq!(c.remaining(t0 + Duration::from_millis(3_900)), Some(Duration::ZERO));
    assert_eq!(c.remaining(t0 + Duration::from_millis(2_800)), Some(Duration::from_millis(200)));
}

#[test]
fn a_flood_beyond_twice_the_cap_is_dropped_and_counted() {
    let mut c = Coalescer::default();
    let big: Vec<OsString> = (0..MAX_PATHS).map(|i| OsString::from(format!("C:\\{i}.pdf"))).collect();
    let now = Instant::now();
    c.push(big.clone(), now);
    c.push(big.clone(), now);
    c.push(os(&["C:\\x.pdf"]), now);
    let (raw, dropped) = c.take();
    assert_eq!((raw.len(), dropped), (2, 1));
    let req = validate_all(Vec::new(), dropped);
    assert_eq!(req.ignored, vec![Ignored { reason: Reason::TooMany, count: 1 }]);
}

#[test]
fn the_pending_request_is_consumed_once() {
    let t = tempfile::tempdir().unwrap();
    let a = pdf(t.path(), "a.pdf");
    let launch = Launch::default();
    assert!(launch.push_raw(os(&[&s(&a)]), Instant::now()));
    assert!(!launch.push_raw(os(&[&s(&a), "--run"]), Instant::now()));
    let (raw, dropped) = launch.take_raw();
    launch.add(validate_all(raw, dropped));
    let first = launch.take();
    assert_eq!((first.paths.len(), first.notices.len()), (1, 1));
    assert!(launch.take().is_empty());
}

#[test]
fn the_request_travels_in_camel_case_with_the_reason_codes_the_interface_translates() {
    let mut r = LaunchRequest::default();
    r.ignore(Reason::NotPdf, 1);
    r.ignore(Reason::InvalidName, 1);
    r.ignore(Reason::TooMany, 1);
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(json["ignored"][0]["reason"], "notPdf");
    assert_eq!(json["ignored"][1]["reason"], "tooMany");
    assert_eq!(json["ignored"][2]["reason"], "invalidName");
    assert!(json.get("notices").is_some() && json.get("dest").is_some());
}

#[test]
fn every_notice_code_exists_in_both_languages() {
    use crate::i18n::{text, Locale};
    let params: BTreeMap<String, String> = [("option".to_owned(), "--x".to_owned()), ("path".to_owned(), r"C:\x".to_owned())].into();
    for code in ["engine.launch.unknownOption", "engine.launch.missingValue", "engine.launch.destRejected"] {
        let (es, en) = (text(Locale::Es, code, &params), text(Locale::En, code, &params));
        assert!(es != code && en != code && es != en, "{code}: {es} / {en}");
        assert!(!es.contains("{{") && !en.contains("{{"), "{code}");
    }
}
