use crate::i18n::Msg;
use crate::merge::Layout;
use std::path::Path;
pub struct NameVars {
    pub n: u32,
    /// Letra de las partes de un lote re-cortado por peso (`""`, `"b"`, `"c"`…): `{n}` rinde `003b`.
    pub n_suffix: String,
    pub total: u32,
    pub pages: u32,
    pub size: String,
    pub date: String,
    pub time: String,
    pub first: String,
    pub last: String,
    pub folder: String,
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1",
    "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

const MAX_WIDTH: usize = 20;

/// Variables cuyo valor es distinto en cada lote de una misma unión. Solo `{n}` lo garantiza:
/// `{primero}`/`{ultimo}` pueden repetirse si hay PDFs homónimos en carpetas distintas.
const MAX_NAME: usize = 120;
const PER_LOT_UNIQUE: [&str; 1] = ["n"];

/// Hash FNV-1a de 32 bits: estable entre ejecuciones, para distinguir nombres cortados.
fn fnv32(s: &str) -> u32 {
    s.bytes().fold(0x811c_9dc5, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

/// Letra de la parte `part` de un lote re-cortado: la 1.ª no lleva (`""`), la 2.ª `b`, la 3.ª `c`… la 27.ª `aa`.
pub fn part_suffix(part: u32) -> String {
    let letter = |i: u32| char::from(b'a' + (i % 26) as u8);
    match part {
        0 | 1 => String::new(),
        p if p <= 26 => letter(p - 1).to_string(),
        p => {
            let j = p - 27;
            format!("{}{}", letter(j / 26), letter(j))
        }
    }
}

pub fn sanitize(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim_end_matches(['.', ' ']);
    let mut out: String = if trimmed.chars().count() > MAX_NAME {
        // Al cortar se pierde el final: se añade un hash del nombre completo para que dos nombres
        // largos que solo difieren ahí no acaben llamándose igual.
        let head: String = trimmed.chars().take(MAX_NAME - 9).collect();
        format!("{}~{:08x}", head.trim_end_matches(['.', ' ']), fnv32(trimmed))
    } else {
        trimmed.to_string()
    };
    let stem = out.split('.').next().unwrap_or("").trim_end_matches(' ').to_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        out.insert(0, '_');
    }
    out
}

pub fn render(template: &str, vars: &NameVars) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let close = after.find('}').ok_or_else(|| Msg::new("engine.template.unclosed").ipc())?;
        let token = &after[..close];
        let (name, width) = match token.split_once(':') {
            Some((n, w)) => (
                n,
                // Tope de ancho: evita reservar memoria desmedida con una plantilla como {n:4000000000}.
                w.parse::<usize>().ok().filter(|w| *w <= MAX_WIDTH).ok_or_else(|| Msg::new("engine.template.badWidth").with("token", format!("{{{token}}}")).ipc())?,
            ),
            None => (token, 0),
        };
        let value = match name {
            "n" => format!("{:0>width$}{}", vars.n, vars.n_suffix, width = width),
            "total" => format!("{:0>width$}", vars.total, width = width),
            "paginas" => format!("{:0>width$}", vars.pages, width = width),
            "peso" => vars.size.clone(),
            "fecha" => vars.date.clone(),
            "hora" => vars.time.clone(),
            "primero" => vars.first.clone(),
            "ultimo" => vars.last.clone(),
            "carpeta" => vars.folder.clone(),
            other => return Err(Msg::new("engine.template.unknownVar").with("name", format!("{{{other}}}")).ipc()),
        };
        out.push_str(&value);
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    let name = sanitize(&out);
    if name.is_empty() {
        return Err(Msg::new("engine.template.emptyName").ipc());
    }
    Ok(name)
}

/// Nombres de variables usadas en la plantilla (sin ancho). Asume una plantilla ya renderizable.
fn used_variables(template: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        let after = &rest[open + 1..];
        let Some(close) = after.find('}') else { break };
        let token = &after[..close];
        out.push(token.split_once(':').map_or(token, |(n, _)| n));
        rest = &after[close + 1..];
    }
    out
}

/// Valida la plantilla antes de unir: sintaxis, variables conocidas y nombre no vacío.
/// Con `overwrite_conflict` exige además una variable distinta en cada lote (`{n}`);
/// si no, un lote sobrescribiría en silencio al sellado justo antes.
pub fn validate_template(template: &str, overwrite_conflict: bool) -> Result<(), String> {
    let sample = NameVars {
        n: 1,
        n_suffix: String::new(),
        total: 1,
        pages: 1,
        size: "1,0MB".into(),
        date: "2000-01-01".into(),
        time: "00-00".into(),
        first: "primero".into(),
        last: "ultimo".into(),
        folder: "carpeta".into(),
    };
    render(template, &sample)?;
    if overwrite_conflict && !used_variables(template).iter().any(|v| PER_LOT_UNIQUE.contains(v)) {
        return Err(Msg::new("engine.template.overwriteNeedsN").ipc());
    }
    Ok(())
}

/// Presupuesto de la ruta completa del `.part` de un lote (margen de 20 sobre MAX_PATH = 260 para `.t12`, copias «(2)»…).
pub const MAX_TOTAL: usize = 240;
/// Largo mínimo de un nombre acortado: por debajo, la carpeta de destino es demasiado larga para guardar nada.
pub const MIN_BASE: usize = 24;
/// `.pdf.part`: lo que se añade al nombre base para el archivo de trabajo.
const WORK_SUFFIX: usize = ".pdf.part".len();

/// Largo que cuenta Windows (unidades UTF-16), no caracteres ni bytes.
fn u16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Hash SHA-256 de 8 hex del nombre completo: estable entre ejecuciones y mucho más fuerte que FNV-32.
fn sha8(s: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(s.as_bytes()).iter().take(4).map(|b| format!("{b:02x}")).collect()
}

/// Cuánto ocupa la ruta de trabajo de un lote de nombre `base` en `dest` (con subcarpeta propia el nombre cuenta dos veces).
fn work_len(dest: &Path, layout: Layout, base_len: usize, extra: usize) -> usize {
    let folder = u16_len(&dest.to_string_lossy());
    let sub = if layout == Layout::Subfolder { base_len + 1 } else { 0 };
    folder + 1 + sub + base_len + WORK_SUFFIX + extra
}

/// Acorta `base` (ya saneado) para que la ruta del `.part` quepa en `MAX_TOTAL` unidades UTF-16 (P8): conserva el inicio y añade
/// `~` + 8 hex de SHA-256 del nombre completo. Devuelve el nombre y si se acortó. Sin sitio ni con `MIN_BASE` caracteres, la carpeta de
/// destino es demasiado larga y el lote no se une (`engine.path.destTooLong`). `extra` reserva sufijos adicionales. Pura.
pub fn fit_to_path(dest: &Path, layout: Layout, base: &str, extra: usize) -> Result<(String, bool), Msg> {
    let len = u16_len(base);
    if work_len(dest, layout, len, extra) <= MAX_TOTAL {
        return Ok((base.to_owned(), false));
    }
    let per_char = if layout == Layout::Subfolder { 2 } else { 1 };
    let fixed = work_len(dest, layout, 0, extra);
    let room = MAX_TOTAL.saturating_sub(fixed) / per_char;
    if room < MIN_BASE {
        return Err(Msg::new("engine.path.destTooLong"));
    }
    // `head` + «~» + 8 hex = `room` unidades como mucho.
    let mut head = String::new();
    let mut used = 0usize;
    for c in base.chars() {
        let w = c.len_utf16();
        if used + w > room - 9 {
            break;
        }
        head.push(c);
        used += w;
    }
    let head = head.trim_end_matches(['.', ' ']);
    Ok((format!("{head}~{}", sha8(base)), true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dest(n: usize) -> PathBuf {
        // «C:» + relleno hasta n unidades.
        PathBuf::from(format!("C:\\{}", "d".repeat(n - 3)))
    }

    #[test]
    fn a_name_that_fits_is_left_alone() {
        let (name, short) = fit_to_path(&dest(50), Layout::Flat, "Lote_001_p15", 0).unwrap();
        assert_eq!((name.as_str(), short), ("Lote_001_p15", false));
    }

    #[test]
    fn a_long_name_in_a_long_folder_is_shortened_with_a_stable_hash() {
        let base = "A".repeat(120);
        let (name, short) = fit_to_path(&dest(150), Layout::Flat, &base, 0).unwrap();
        assert!(short);
        // La ruta del .part cabe en el presupuesto y el nombre acaba en «~» + 8 hex.
        assert!(work_len(&dest(150), Layout::Flat, name.encode_utf16().count(), 0) <= MAX_TOTAL, "{name}");
        let (head, hash) = name.rsplit_once('~').unwrap();
        assert_eq!(hash.len(), 8);
        assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(base.starts_with(head));
        // Estable entre ejecuciones y entre llamadas.
        assert_eq!(fit_to_path(&dest(150), Layout::Flat, &base, 0).unwrap().0, name);
        // Y el hash es el SHA-256 conocido del nombre completo (no FNV).
        assert_eq!(sha8("abc"), "ba7816bf");
    }

    #[test]
    fn two_names_sharing_their_first_100_characters_do_not_collide() {
        let (a, b) = (format!("{}1", "x".repeat(119)), format!("{}2", "x".repeat(119)));
        let (fa, fb) = (fit_to_path(&dest(150), Layout::Flat, &a, 0).unwrap().0, fit_to_path(&dest(150), Layout::Flat, &b, 0).unwrap().0);
        assert_ne!(fa, fb);
    }

    #[test]
    fn a_subfolder_per_lot_counts_the_name_twice() {
        let base = "B".repeat(100);
        let flat = fit_to_path(&dest(60), Layout::Flat, &base, 0).unwrap();
        let sub = fit_to_path(&dest(60), Layout::Subfolder, &base, 0).unwrap();
        assert!(!flat.1 && sub.1, "con subcarpeta el mismo nombre ya no cabe: {sub:?}");
        assert!(work_len(&dest(60), Layout::Subfolder, sub.0.encode_utf16().count(), 0) <= MAX_TOTAL);
    }

    #[test]
    fn a_destination_too_long_for_even_the_minimum_name_fails_with_a_code() {
        let e = fit_to_path(&dest(232), Layout::Flat, &"C".repeat(60), 0).unwrap_err();
        assert_eq!(e.code, "engine.path.destTooLong");
        // Justo en el límite aún cabe un nombre mínimo.
        assert!(fit_to_path(&dest(240 - 1 - WORK_SUFFIX - MIN_BASE), Layout::Flat, &"C".repeat(60), 0).is_ok());
        assert!(fit_to_path(&dest(240 - 1 - WORK_SUFFIX - MIN_BASE + 1), Layout::Flat, &"C".repeat(60), 0).is_err());
    }

    #[test]
    fn the_length_is_measured_in_utf16_units_not_characters() {
        // «😀» son 2 unidades UTF-16 (4 bytes en UTF-8, 1 carácter): el recuento de Windows es el de unidades.
        let base = "😀".repeat(60);
        let (name, short) = fit_to_path(&dest(150), Layout::Flat, &base, 0).unwrap();
        assert!(short);
        assert!(work_len(&dest(150), Layout::Flat, name.encode_utf16().count(), 0) <= MAX_TOTAL, "{name}");
        // El corte no parte un carácter de dos unidades.
        assert!(name.is_char_boundary(name.len()));
    }

    #[test]
    fn extra_reserves_room_for_more_suffixes() {
        let base = "D".repeat(60);
        let tight = dest(240 - 1 - WORK_SUFFIX - 60);
        assert!(!fit_to_path(&tight, Layout::Flat, &base, 0).unwrap().1);
        assert!(fit_to_path(&tight, Layout::Flat, &base, 10).unwrap().1);
    }

    #[test]
    fn template_errors_carry_a_code_the_interface_translates() {
        let err = |t: &str| Msg::from_err(validate_template(t, false).unwrap_err());
        assert_eq!(err("{n").code, "engine.template.unclosed");
        assert_eq!(err("{zzz}").code, "engine.template.unknownVar");
        assert_eq!(err("{zzz}").params["name"], "{zzz}");
        assert_eq!(err("{n:abc}").code, "engine.template.badWidth");
        let en = err("{zzz}").render(crate::i18n::Locale::En);
        assert_eq!(en, "Unknown variable: {zzz}.");
    }

    #[test]
    fn long_names_that_differ_only_after_the_cut_stay_distinct() {
        let base = "x".repeat(130);
        let (a, b) = (sanitize(&format!("{base}A")), sanitize(&format!("{base}B")));
        assert_ne!(a, b, "dos nombres largos distintos no deben colapsar en el mismo");
        assert!(a.chars().count() <= 120 && b.chars().count() <= 120);
        assert_eq!(a, sanitize(&format!("{base}A")), "es determinista");
        assert_eq!(sanitize("corto"), "corto", "los nombres cortos no cambian");
    }

    fn vars() -> NameVars {
        NameVars {
            n: 2,
            n_suffix: String::new(),
            total: 26,
            pages: 50,
            size: "4,6MB".into(),
            date: "2026-12-08".into(),
            time: "10-30".into(),
            first: "contrato_01".into(),
            last: "informe_03".into(),
            folder: "Clientes".into(),
        }
    }

    #[test]
    fn folder_variable_uses_the_folder_of_the_first_document() {
        assert_eq!(render("{carpeta}_{n}", &vars()).unwrap(), "Clientes_2");
        let mut v = vars();
        v.folder = "Año: 2026/Q1".into();
        assert_eq!(render("{carpeta}", &v).unwrap(), "Año_ 2026_Q1", "se sanea como cualquier nombre");
        assert!(validate_template("{carpeta}-{n}", false).is_ok());
    }

    #[test]
    fn default_template() {
        assert_eq!(render("Lote_{n:3}_p{paginas}", &vars()).unwrap(), "Lote_002_p50");
    }

    #[test]
    fn all_variables() {
        let t = "{n}-{total}-{paginas}-{peso}-{fecha}-{hora}-{primero}-{ultimo}";
        assert_eq!(
            render(t, &vars()).unwrap(),
            "2-26-50-4,6MB-2026-12-08-10-30-contrato_01-informe_03"
        );
    }

    #[test]
    fn unknown_variable_is_an_error() {
        assert!(render("{nada}", &vars()).unwrap_err().contains("nada"));
    }

    #[test]
    fn unclosed_brace_is_an_error() {
        assert!(render("Lote_{n", &vars()).is_err());
    }

    #[test]
    fn empty_result_is_an_error() {
        assert!(render("", &vars()).is_err());
    }

    #[test]
    fn invalid_windows_characters_are_replaced() {
        assert_eq!(sanitize("a<b>c:d\"e/f\\g|h?i*j"), "a_b_c_d_e_f_g_h_i_j");
        assert_eq!(sanitize("fin. "), "fin");
    }

    #[test]
    fn reserved_device_names_are_prefixed() {
        assert_eq!(sanitize("CON"), "_CON");
        assert_eq!(sanitize("lpt1"), "_lpt1");
    }

    #[test]
    fn reserved_names_with_extension_are_prefixed() {
        assert_eq!(sanitize("CON.backup"), "_CON.backup");
        assert_eq!(sanitize("nul.x"), "_nul.x");
        assert_eq!(sanitize("CON .x"), "_CON .x");
        assert_eq!(sanitize("aux.1"), "_aux.1");
    }

    #[test]
    fn long_names_are_capped_at_120() {
        let long = "x".repeat(300);
        assert_eq!(sanitize(&long).chars().count(), 120);
    }

    #[test]
    fn validate_accepts_default_and_rejects_bad_templates() {
        assert!(validate_template("Lote_{n:3}_p{paginas}", false).is_ok());
        assert!(validate_template("{nada}", false).unwrap_err().contains("nada"));
        assert!(validate_template("", false).is_err());
        assert!(validate_template("   ", false).is_err());
        assert!(validate_template("Lote_{n", false).is_err());
    }

    #[test]
    fn validate_caps_the_width() {
        assert!(validate_template("{n:4000000000}", false).is_err());
        assert!(validate_template("{n:20}", false).is_ok());
    }

    #[test]
    fn overwrite_requires_a_per_lot_variable() {
        assert!(validate_template("Union", true).unwrap_err().contains("{n}"));
        assert!(validate_template("Union_{fecha}_{paginas}", true).is_err());
        assert!(validate_template("Union_{n}", true).is_ok());
        assert!(validate_template("Union_{n:3}", true).is_ok());
    }

    #[test]
    fn repeated_names_are_fine_without_overwrite() {
        assert!(validate_template("Union", false).is_ok());
    }

    #[test]
    fn part_letters_go_b_c_and_then_double() {
        let l = |p| part_suffix(p);
        assert_eq!((l(1), l(2), l(3), l(26)), (String::new(), "b".into(), "c".into(), "z".into()));
        assert_eq!((l(27), l(28), l(53)), ("aa".into(), "ab".into(), "ba".into()));
        assert_eq!(l(0), "");
    }

    #[test]
    fn a_part_letter_follows_the_padded_number_and_the_total_stays_the_plans() {
        let mut v = vars();
        v.n = 3;
        assert_eq!(render("Lote_{n:3}_p{paginas}", &v).unwrap(), "Lote_003_p50");
        v.n_suffix = "b".into();
        assert_eq!(render("Lote_{n:3}_p{paginas}", &v).unwrap(), "Lote_003b_p50");
        assert_eq!(render("{n}", &v).unwrap(), "3b");
        assert_eq!(render("{n:2}/{total}", &v).unwrap_or_default(), "03b_26", "la barra se sanea y el total sigue siendo el del plan");
    }

    #[test]
    fn a_template_without_n_is_untouched_by_the_letter() {
        let mut v = vars();
        v.n_suffix = "c".into();
        assert_eq!(render("Union_{fecha}", &v).unwrap(), "Union_2026-12-08");
    }
}
