//! Textos del motor por idioma. Lee los MISMOS catálogos JSON que la interfaz (`src/locales/*.json`), solo el subárbol
//! `engine`: un único sitio donde traducir. Sin librería: interpolación `{{x}}`, formato `{{x, bytes}}` y plurales `_one`/`_other`.
//!
//! Respaldo (nunca un pánico ni un texto vacío): idioma pedido → inglés → español → la propia clave.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

const ES: &str = include_str!("../../src/locales/es.json");
const EN: &str = include_str!("../../src/locales/en.json");

/// Idiomas del motor. Añadir uno: ver `docs/` («añadir un idioma») y `plural`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Locale {
    #[default]
    Es,
    En,
}

impl Locale {
    /// `"en"`, `"en-US"`, `"EN"` → `En`; `"es"`, vacío o cualquier otro → `Es` (idioma por defecto del producto).
    pub fn parse(s: &str) -> Self {
        let base = s.trim().split(['-', '_']).next().unwrap_or("").to_ascii_lowercase();
        if base == "en" {
            Self::En
        } else {
            Self::Es
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::Es => "es",
            Self::En => "en",
        }
    }

    /// CSV: `es` usa `;` y coma decimal (Excel en español); `en` usa `,` y punto decimal (spec i18n §3.3).
    pub fn csv_separator(self) -> char {
        match self {
            Self::Es => ';',
            Self::En => ',',
        }
    }

    pub fn decimal(self) -> char {
        match self {
            Self::Es => ',',
            Self::En => '.',
        }
    }

    /// Categoría de plural de `n` en este idioma (`es` y `en`: `one` si n = 1).
    fn plural(self, n: i64) -> &'static str {
        if n == 1 {
            "one"
        } else {
            "other"
        }
    }
}

/// Valor por defecto de `serde` para el idioma de una petición.
pub fn default_es() -> String {
    "es".into()
}

type Catalog = HashMap<String, String>;

/// Aplana el subárbol `engine` del catálogo a claves `engine.a.b`.
fn flatten(raw: &str) -> Catalog {
    fn walk(prefix: &str, v: &serde_json::Value, out: &mut Catalog) {
        match v {
            serde_json::Value::String(s) => {
                out.insert(prefix.to_owned(), s.clone());
            }
            serde_json::Value::Object(m) => {
                for (k, v) in m {
                    walk(&format!("{prefix}.{k}"), v, out);
                }
            }
            _ => {}
        }
    }
    let mut out = Catalog::new();
    if let Ok(root) = serde_json::from_str::<serde_json::Value>(raw) {
        if let Some(engine) = root.get("engine") {
            walk("engine", engine, &mut out);
        }
    }
    out
}

fn catalogs() -> &'static (Catalog, Catalog) {
    static CATALOGS: OnceLock<(Catalog, Catalog)> = OnceLock::new();
    CATALOGS.get_or_init(|| (flatten(ES), flatten(EN)))
}

fn catalog(l: Locale) -> &'static Catalog {
    let (es, en) = catalogs();
    match l {
        Locale::Es => es,
        Locale::En => en,
    }
}

/// Texto de una clave con respaldo `idioma → en → es → clave`.
fn lookup(l: Locale, key: &str) -> Option<&'static str> {
    [catalog(l), &catalogs().1, &catalogs().0].into_iter().find_map(|c| c.get(key).map(String::as_str))
}

/// «12,3 MB» / «12.3 MB» (1 decimal; bytes enteros bajo 1 KB).
pub fn format_bytes(l: Locale, n: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let (mut v, mut i) = (n as f64, 0usize);
    while v >= 1024.0 && i < UNITS.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    let text = if i == 0 { format!("{}", v.round() as u64) } else { format!("{v:.1}").replace('.', &l.decimal().to_string()) };
    format!("{text} {}", UNITS[i])
}

fn apply_format(l: Locale, value: &str, fmt: Option<&str>) -> String {
    match fmt {
        Some("bytes") => value.parse::<u64>().map_or_else(|_| value.to_owned(), |n| format_bytes(l, n)),
        _ => value.to_owned(),
    }
}

/// Sustituye `{{nombre}}` y `{{nombre, formato}}`; una variable ausente queda tal cual (nunca pánico).
fn interpolate(l: Locale, template: &str, params: &BTreeMap<String, String>) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find("{{") {
        out.push_str(&rest[..open]);
        let after = &rest[open + 2..];
        let Some(close) = after.find("}}") else {
            out.push_str(&rest[open..]);
            return out;
        };
        let token = &after[..close];
        let (name, fmt) = token.split_once(',').map_or((token.trim(), None), |(n, f)| (n.trim(), Some(f.trim())));
        match params.get(name) {
            Some(v) => out.push_str(&apply_format(l, v, fmt)),
            None => out.push_str(&rest[open..open + 2 + close + 2]),
        }
        rest = &after[close + 2..];
    }
    out.push_str(rest);
    out
}

/// Resuelve los anidados `$t(clave)` de una plantilla del catálogo (la misma sintaxis que i18next: la interfaz los resuelve sola).
/// Solo se anida el TEXTO DEL CATÁLOGO, nunca el valor de una variable (un nombre de archivo con «$t(…)» no se interpreta).
fn resolve_nesting(l: Locale, template: &str, depth: u8) -> String {
    const OPEN: &str = "$t(";
    if depth == 0 || !template.contains(OPEN) {
        return template.to_owned();
    }
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(at) = rest.find(OPEN) {
        out.push_str(&rest[..at]);
        let after = &rest[at + OPEN.len()..];
        let Some(close) = after.find(')') else {
            out.push_str(&rest[at..]);
            return out;
        };
        let key = after[..close].trim();
        out.push_str(&lookup(l, key).map_or_else(|| key.to_owned(), |t| resolve_nesting(l, t, depth - 1)));
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    out
}

/// Texto de `key` en `l`; con `count` en los parámetros elige `key_one`/`key_other`.
pub fn text(l: Locale, key: &str, params: &BTreeMap<String, String>) -> String {
    let plural_key = params.get("count").and_then(|c| c.parse::<i64>().ok()).map(|n| format!("{key}_{}", l.plural(n)));
    let template = plural_key.as_deref().and_then(|k| lookup(l, k)).or_else(|| lookup(l, key));
    template.map_or_else(|| key.to_owned(), |t| interpolate(l, &resolve_nesting(l, t, 3), params))
}

/// Un mensaje con código: viaja por IPC con su código y parámetros (la interfaz lo traduce al idioma ACTUAL)
/// y se renderiza en el idioma de la petición para los reportes y el historial.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Msg {
    pub code: String,
    #[serde(default)]
    pub params: BTreeMap<String, String>,
}

impl Msg {
    pub fn new(code: &str) -> Self {
        Self { code: code.to_owned(), params: BTreeMap::new() }
    }

    pub fn with(mut self, k: &str, v: impl ToString) -> Self {
        self.params.insert(k.to_owned(), v.to_string());
        self
    }

    /// Un texto libre que no se traduce (salida de qpdf/PDFium, mensajes del sistema): `{{text}}` en todo idioma.
    pub fn raw(text: impl Into<String>) -> Self {
        Self::new("engine.raw").with("text", text.into())
    }

    pub fn render(&self, l: Locale) -> String {
        text(l, &self.code, &self.params)
    }

    /// Reconstruye un mensaje desde el `String` de un error: si es el JSON de `to_ipc` recupera código y parámetros;
    /// si no (error de una herramienta externa, del sistema operativo…) es un texto libre (`raw`).
    pub fn from_err(s: impl Into<String>) -> Self {
        let s = s.into();
        serde_json::from_str::<serde_json::Value>(&s)
            .ok()
            .and_then(|v| {
                let code = v.get("code")?.as_str()?.to_owned();
                let params = v.get("params").and_then(|p| serde_json::from_value(p.clone()).ok()).unwrap_or_default();
                Some(Self { code, params })
            })
            .unwrap_or_else(|| Self::raw(s))
    }

    /// Atajo para el `Err(String)` de un comando Tauri en el idioma por defecto (la interfaz traduce por código).
    pub fn ipc(&self) -> String {
        self.to_ipc(Locale::Es)
    }

    /// Error de un comando Tauri: JSON `{"code","params","text"}` donde `text` es el español de respaldo.
    pub fn to_ipc(&self, l: Locale) -> String {
        serde_json::json!({ "code": self.code, "params": self.params, "text": self.render(l) }).to_string()
    }
}

/// «3», «3 y 3b», «3, 3b y 3c» (según el idioma).
pub fn join_list(l: Locale, items: &[String]) -> String {
    let and = text(l, "engine.list.and", &BTreeMap::new());
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} {and} {last}", head.join(", ")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    #[test]
    fn the_engine_catalogs_load_and_are_not_empty() {
        assert!(catalogs().0.len() > 10 && catalogs().1.len() > 10);
        assert!(catalogs().0.keys().all(|k| k.starts_with("engine.")));
    }

    #[test]
    fn the_spanish_texts_are_the_ones_the_engine_always_had() {
        let es = |code: &str, params: &[(&str, &str)]| text(Locale::Es, code, &p(params));
        assert_eq!(es("engine.merge.pageMismatch", &[("expected", "5"), ("written", "4")]), "Se esperaban 5 páginas y se escribieron 4.");
        assert_eq!(es("engine.merge.noBookmarks", &[("detail", "x")]), "Se unió sin marcadores: x");
        assert_eq!(es("engine.merge.noIndex", &[("detail", "x")]), "Se unió sin hoja índice: x");
        assert_eq!(es("engine.merge.noMetadata", &[("detail", "x")]), "Se unió sin metadatos del lote: x");
        assert_eq!(es("engine.changed.gone", &[("name", "a.pdf")]), "«a.pdf» ya no está o no se puede leer.");
        assert_eq!(es("engine.changed.size", &[("name", "a.pdf")]), "«a.pdf» cambió de tamaño desde el análisis. Vuelve a añadirlo.");
        assert_eq!(es("engine.changed.modified", &[("name", "a.pdf")]), "«a.pdf» cambió desde el análisis (se modificó). Vuelve a añadirlo.");
        assert_eq!(es("engine.excluded.size", &[("name", "a.pdf")]), "Se excluyó del lote: «a.pdf» cambió de tamaño desde el análisis. Vuelve a añadirlo.");
        assert_eq!(es("engine.report.sealed", &[]), "Sellado");
        assert_eq!(es("engine.report.indexNote", &[("pages", "2")]), "lleva hoja índice (páginas 1-2)");
    }

    #[test]
    fn english_exists_and_differs_from_spanish_for_the_same_code() {
        let en = text(Locale::En, "engine.merge.pageMismatch", &p(&[("expected", "5"), ("written", "4")]));
        assert_eq!(en, "Expected 5 pages but 4 were written.");
    }

    #[test]
    fn a_missing_key_falls_back_to_the_key_and_a_missing_variable_stays_visible_without_panicking() {
        assert_eq!(text(Locale::En, "engine.no.existe", &BTreeMap::new()), "engine.no.existe");
        let t = text(Locale::Es, "engine.merge.pageMismatch", &p(&[("expected", "5")]));
        assert!(t.contains("{{written}}") && t.contains('5'));
        assert_eq!(interpolate(Locale::Es, "abierta {{x", &BTreeMap::new()), "abierta {{x");
    }

    #[test]
    fn plural_categories_follow_the_count() {
        assert_eq!(Locale::Es.plural(1), "one");
        assert_eq!(Locale::En.plural(0), "other");
        assert_eq!(Locale::En.plural(3), "other");
    }

    #[test]
    fn bytes_format_per_locale_like_the_interface() {
        assert_eq!(format_bytes(Locale::Es, 1536), "1,5 KB");
        assert_eq!(format_bytes(Locale::En, 1536), "1.5 KB");
        assert_eq!(format_bytes(Locale::Es, 12), "12 B");
        let msg = Msg::new("engine.recut.stillOver").with("real", 12_000_000u64).with("max", 10_485_760u64).with("attempts", 2);
        assert!(msg.render(Locale::Es).contains("11,4 MB") && msg.render(Locale::En).contains("11.4 MB"));
    }

    #[test]
    fn locale_parse_falls_back_to_spanish() {
        assert_eq!(Locale::parse("en-US"), Locale::En);
        assert_eq!(Locale::parse("EN"), Locale::En);
        assert_eq!(Locale::parse("fr"), Locale::Es);
        assert_eq!(Locale::parse(""), Locale::Es);
    }

    #[test]
    fn to_ipc_is_valid_json_with_the_spanish_text() {
        let m = Msg::new("engine.merge.pageMismatch").with("expected", 3).with("written", 2);
        let v: serde_json::Value = serde_json::from_str(&m.to_ipc(Locale::Es)).unwrap();
        assert_eq!(v["code"], "engine.merge.pageMismatch");
        assert_eq!(v["params"]["expected"], "3");
        assert_eq!(v["text"], "Se esperaban 3 páginas y se escribieron 2.");
    }

    #[test]
    fn raw_text_passes_through_untranslated() {
        assert_eq!(Msg::raw("PDF dañado: x").render(Locale::En), "PDF dañado: x");
    }

    #[test]
    fn lists_join_with_the_language_conjunction() {
        let v = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(join_list(Locale::Es, &v(&["3"])), "3");
        assert_eq!(join_list(Locale::Es, &v(&["3", "3b"])), "3 y 3b");
        assert_eq!(join_list(Locale::En, &v(&["3", "3b", "3c"])), "3, 3b and 3c");
    }

    #[test]
    fn command_and_engine_errors_keep_their_spanish_text_and_have_a_different_english_one() {
        type Case<'a> = (&'a str, &'a [(&'a str, &'a str)], &'a str);
        let cases: [Case; 12] = [
            ("engine.err.needsPassword", &[], "El PDF necesita contraseña"),
            ("engine.err.corrupt", &[("detail", "x")], "PDF dañado: x"),
            ("engine.cmd.noLots", &[], "No hay lotes que unir."),
            ("engine.cmd.destEmpty", &[], "Elige una carpeta en «Guardar en»."),
            ("engine.cmd.docGone", &[("path", "C:/a.pdf")], "El documento ya no está: C:/a.pdf"),
            ("engine.cmd.mergeRunning", &[], "Ya hay una unión en curso"),
            ("engine.plan.needLimit", &[], "Activa al menos un límite (páginas o peso)."),
            ("engine.plan.pagesTooBig", &[("max", "9")], "El límite de páginas no puede superar 9."),
            ("engine.template.unclosed", &[], "Falta cerrar una llave «}» en la plantilla."),
            ("engine.template.unknownVar", &[("name", "{x}")], "Variable desconocida: {x}."),
            ("engine.originals.changed", &[("name", "a.pdf")], "«a.pdf» cambió desde el análisis: no se tocó."),
            ("engine.index.continued", &[("title", "L1")], "L1 (continuación)"),
        ];
        for (code, params, es) in cases {
            assert_eq!(text(Locale::Es, code, &p(params)), es, "{code}");
            let en = text(Locale::En, code, &p(params));
            assert_ne!(en, es, "{code} sin traducir");
            assert!(!en.contains("engine."), "{code}");
        }
    }

    #[test]
    fn an_ipc_error_round_trips_and_free_text_becomes_raw() {
        let m = Msg::new("engine.cmd.docGone").with("path", "C:/x.pdf");
        assert_eq!(Msg::from_err(m.ipc()), m);
        assert_eq!(Msg::from_err("Acceso denegado (os error 5)"), Msg::raw("Acceso denegado (os error 5)"));
        assert_eq!(Msg::from_err("{\"otro\": 1}").code, "engine.raw");
    }

    #[test]
    fn engine_errors_become_messages_with_code_in_both_languages() {
        use crate::engine::EngineError;
        let e = EngineError::Corrupt("sin catálogo".into());
        assert_eq!(e.msg().render(Locale::Es), e.to_string());
        assert_eq!(e.msg().render(Locale::En), "Damaged PDF: sin catálogo");
        assert_eq!(EngineError::WrongPassword.msg().render(Locale::En), "Wrong password");
    }

    #[test]
    fn every_engine_key_of_spanish_exists_in_english_with_the_same_variables() {
        let vars = |s: &str| {
            let mut v: Vec<String> = s.split("{{").skip(1).filter_map(|x| x.split("}}").next()).map(|x| x.split(',').next().unwrap().trim().to_owned()).collect();
            v.sort();
            v.dedup();
            v
        };
        let (es, en) = catalogs();
        for (k, v) in es {
            let e = en.get(k).unwrap_or_else(|| panic!("falta en inglés: {k}"));
            assert_eq!(vars(v), vars(e), "variables distintas en {k}");
        }
        assert_eq!(es.len(), en.len(), "el inglés tiene claves que el español no");
    }
}
