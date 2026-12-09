pub struct NameVars {
    pub n: u32,
    pub total: u32,
    pub pages: u32,
    pub size: String,
    pub date: String,
    pub time: String,
    pub first: String,
    pub last: String,
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1",
    "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn sanitize(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let mut out: String = cleaned.trim_end_matches(['.', ' ']).chars().take(120).collect();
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
        let close = after.find('}').ok_or("Falta cerrar una llave «}» en la plantilla.")?;
        let token = &after[..close];
        let (name, width) = match token.split_once(':') {
            Some((n, w)) => (n, w.parse::<usize>().map_err(|_| format!("Ancho inválido en {{{token}}}."))?),
            None => (token, 0),
        };
        let value = match name {
            "n" => format!("{:0>width$}", vars.n, width = width),
            "total" => format!("{:0>width$}", vars.total, width = width),
            "paginas" => format!("{:0>width$}", vars.pages, width = width),
            "peso" => vars.size.clone(),
            "fecha" => vars.date.clone(),
            "hora" => vars.time.clone(),
            "primero" => vars.first.clone(),
            "ultimo" => vars.last.clone(),
            other => return Err(format!("Variable desconocida: {{{other}}}.")),
        };
        out.push_str(&value);
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    let name = sanitize(&out);
    if name.is_empty() {
        return Err("La plantilla produce un nombre vacío.".into());
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars() -> NameVars {
        NameVars {
            n: 2,
            total: 26,
            pages: 50,
            size: "4,6MB".into(),
            date: "2026-12-08".into(),
            time: "10-30".into(),
            first: "contrato_01".into(),
            last: "informe_03".into(),
        }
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
}
