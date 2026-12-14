//! Verificación de un lote ya escrito (spec H, parte A): tres niveles, dos motores independientes (qpdf y PDFium).
//!
//! - `Fast` (por defecto): lo de siempre (páginas y peso en `merge.rs`); aquí no se hace NADA, ni una llamada al motor.
//! - `Standard`: `qpdf --check` + PDFium reabre y cuenta las mismas páginas + marcadores válidos + primera y última página se dibujan.
//! - `Full`: lo anterior + todas las páginas se dibujan (por muestreo si pasan de 2 000, salvo «exhaustiva») + el texto de la primera
//!   página de cada documento coincide con su original (solo informativo) + la hoja índice trae sus entradas + si va cifrado, abre con la
//!   clave y no abre sin ella.
//!
//! Solo lee. Reglas de desacuerdo (H2): falla por estructura (qpdf) o por recuento de páginas; si PDFium no puede abrir lo que qpdf abre, o
//! una comprobación no está disponible, el resultado queda `Partial` con un aviso (PDFium es más estricto y no es la verdad única). Al
//! agotarse el tiempo (120 s) el lote NO falla: se sella con aviso y el nivel efectivo queda `Partial`.
use crate::engine::{EncryptSpec, EngineError, PdfMerger, PdfReader, Secret, VerifyLevel};
use crate::i18n::{Locale, Msg};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Tiempo máximo de la verificación de un lote.
pub const BUDGET: Duration = Duration::from_secs(120);
/// Desde cuántas páginas el nivel completo muestrea (si no se pide exhaustiva).
pub const SAMPLE_FROM: u32 = 2000;
/// Páginas que se dibujan por llamada a PDFium: entre llamada y llamada se mira la cancelación y el tiempo.
const CHUNK: usize = 25;
/// Ancho (px) del dibujo de la primera y la última página, y de todas en el nivel completo.
const EDGE_WIDTH: u32 = 96;
const FULL_WIDTH: u32 = 48;
/// Letras que se comparan del texto de la primera página de cada documento y el parecido mínimo.
const TEXT_CHARS: usize = 200;
const TEXT_MATCH: f64 = 0.8;

/// Lo que se comprobó de verdad de un lote. `Failed` solo existe en el resultado de un lote que no pasó la verificación.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Verified {
    Fast,
    Standard,
    Full,
    /// Se pidió más que `Fast` pero algo no se pudo comprobar (motor no disponible, tiempo agotado…): el lote se selló con aviso.
    Partial,
    Failed,
}

impl Verified {
    /// Valor estable de la columna `verificacion` del reporte (no se traduce, como los nombres de columna).
    pub fn report_key(self) -> &'static str {
        match self {
            Self::Fast => "rapida",
            Self::Standard => "estandar",
            Self::Full => "completa",
            Self::Partial => "parcial",
            Self::Failed => "fallo",
        }
    }
}

/// Un documento de origen dentro del lote, con lo que hace falta para comparar su contenido.
#[derive(Clone, Debug)]
pub struct VerifyDoc<'a> {
    /// Cómo se llama en la hoja índice (el nombre sin extensión).
    pub title: String,
    pub path: &'a Path,
    pub password: Option<&'a str>,
    /// Primera página del original que entra al lote, y la página del PDF unido donde empieza (ya con la hoja índice).
    pub src_page: u32,
    pub lot_page: u32,
}

pub struct VerifyPlan<'a> {
    pub pdf: &'a Path,
    /// Páginas que debe tener el PDF final (con la hoja índice).
    pub expected_pages: u32,
    pub docs: &'a [VerifyDoc<'a>],
    /// Se escribieron marcadores: hay que encontrarlos.
    pub bookmarks: bool,
    /// Páginas de la hoja índice (0 = sin hoja).
    pub index_pages: u32,
    /// Cifrado de salida: se lee con la clave de apertura y, en `Full`, se comprueba que no abra sin ella.
    pub encrypt: Option<&'a EncryptSpec>,
    pub level: VerifyLevel,
    pub exhaustive: bool,
    pub locale: Locale,
}

#[derive(Debug)]
pub struct VerifyOutcome {
    pub level_done: Verified,
    /// Avisos para el lote (sellado igualmente).
    pub notes: Vec<Msg>,
    /// Por qué el lote no pasa; `Some` = no se sella.
    pub failed: Option<Msg>,
    /// La persona canceló durante la verificación.
    pub cancelled: bool,
}

/// El motor no sabe hacer esa comprobación (no es un fallo del archivo).
fn unavailable(e: &EngineError) -> bool {
    matches!(e, EngineError::Io(crate::engine::Detail::Coded(m)) if ["verifyUnsupported", "readerNoRender", "readerNoDetails", "readerNoText"].iter().any(|n| m.code == format!("engine.detail.{n}")))
}

/// Páginas que se dibujan en el nivel completo y si hubo muestreo: todas, o (en lotes de más de 2 000 páginas) la primera, la última y una de cada 10.
pub fn pages_to_render(total: u32, exhaustive: bool) -> (Vec<u32>, bool) {
    if total <= SAMPLE_FROM || exhaustive {
        return ((1..=total).collect(), false);
    }
    ((1..=total).filter(|p| *p == 1 || *p == total || p % 10 == 0).collect(), true)
}

/// Solo letras y cifras en minúsculas, como mucho `n`: el texto de dos motores se compara sin espacios ni signos.
fn letters(text: &str, n: usize) -> Vec<char> {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).take(n).collect()
}

/// Parecido (0–1) de las primeras letras de dos textos; 1 si no hay nada que comparar en ninguno.
pub fn text_similarity(a: &str, b: &str) -> f64 {
    let (a, b) = (letters(a, TEXT_CHARS), letters(b, TEXT_CHARS));
    let longest = a.len().max(b.len());
    if longest == 0 {
        return 1.0;
    }
    a.iter().zip(&b).filter(|(x, y)| x == y).count() as f64 / longest as f64
}

struct Ctx<'a> {
    plan: &'a VerifyPlan<'a>,
    merger: &'a dyn PdfMerger,
    reader: Option<&'a dyn PdfReader>,
    cancel: &'a AtomicBool,
    clock: &'a dyn Fn() -> Instant,
    deadline: Instant,
    /// Contraseña con la que se lee el archivo final (la de apertura del cifrado de salida, si hay).
    open_pw: Option<&'a str>,
    notes: Vec<Msg>,
    partial: bool,
}

enum Stop {
    Failed(Msg),
    Cancelled,
    TimedOut,
}

impl Ctx<'_> {
    /// Una comprobación que no se pudo hacer: queda anotada y el resultado pasa a `Partial`.
    fn skip(&mut self, what: &str) {
        self.partial = true;
        let note = Msg::new("engine.verify.partial").with("what", what);
        if !self.notes.contains(&note) {
            self.notes.push(note);
        }
    }

    fn check_stop(&self) -> Result<(), Stop> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err(Stop::Cancelled);
        }
        if (self.clock)() >= self.deadline {
            return Err(Stop::TimedOut);
        }
        Ok(())
    }

    fn detail(&self, e: &EngineError) -> String {
        e.msg().render(self.plan.locale)
    }

    /// `qpdf --check`: estructura. Dañado = falla; avisos = nota; sin motor = parcial.
    fn structure(&mut self) -> Result<(), Stop> {
        match self.merger.check_structure(self.plan.pdf, self.open_pw) {
            Ok(w) if w.is_empty() => Ok(()),
            Ok(w) => {
                self.notes.push(Msg::new("engine.verify.checkWarnings").with("count", w.len()).with("first", w.first().cloned().unwrap_or_default()));
                Ok(())
            }
            Err(e) if unavailable(&e) => {
                self.skip("qpdf --check");
                Ok(())
            }
            Err(EngineError::Cancelled) => Err(Stop::Cancelled),
            Err(e) => Err(Stop::Failed(Msg::new("engine.verify.structure").with("detail", self.detail(&e)))),
        }
    }

    /// PDFium reabre el archivo y cuenta lo mismo que qpdf. Que no abra, con qpdf diciendo que está bien, es parcial (no falla).
    fn page_count(&mut self) -> Result<(), Stop> {
        let Some(reader) = self.reader else {
            self.skip("PDFium");
            return Ok(());
        };
        match reader.page_info(self.plan.pdf, self.open_pw) {
            Ok(info) if info.pages == self.plan.expected_pages => Ok(()),
            Ok(info) => Err(Stop::Failed(Msg::new("engine.verify.pages").with("got", info.pages).with("expected", self.plan.expected_pages))),
            Err(_) => {
                self.skip("PDFium");
                Ok(())
            }
        }
    }

    /// Marcadores: tantos como documentos como mínimo y todos con destino dentro del PDF.
    fn bookmarks(&mut self) -> Result<(), Stop> {
        if !self.plan.bookmarks {
            return Ok(());
        }
        match self.merger.outline_targets(self.plan.pdf, self.open_pw) {
            Ok(targets) => {
                if targets.iter().any(|p| *p > self.plan.expected_pages) {
                    return Err(Stop::Failed(Msg::new("engine.verify.bookmarks")));
                }
                let expected = self.plan.docs.len();
                if targets.len() < expected {
                    return Err(Stop::Failed(Msg::new("engine.verify.bookmarkCount").with("got", targets.len()).with("expected", expected)));
                }
                Ok(())
            }
            Err(e) if unavailable(&e) => {
                self.skip("qpdf");
                Ok(())
            }
            Err(EngineError::Cancelled) => Err(Stop::Cancelled),
            Err(e) => Err(Stop::Failed(Msg::new("engine.verify.structure").with("detail", self.detail(&e)))),
        }
    }

    /// Dibuja `pages` a `width` px por tandas. La primera que no se dibuja es un fallo (`render`); si PDFium no puede ni abrir, es parcial.
    fn render(&mut self, pages: &[u32], width: u32) -> Result<(), Stop> {
        let Some(reader) = self.reader else {
            self.skip("PDFium");
            return Ok(());
        };
        for chunk in pages.chunks(CHUNK) {
            self.check_stop()?;
            match reader.render_pages_check(self.plan.pdf, self.open_pw, chunk, width) {
                Ok(()) => {}
                Err((0, _)) => {
                    self.skip("PDFium");
                    return Ok(());
                }
                Err((page, _)) => return Err(Stop::Failed(Msg::new("engine.verify.render").with("page", page))),
            }
        }
        Ok(())
    }

    /// Compara el texto de la primera página de cada documento con el de su original. Solo informa: un parecido bajo es un aviso, y
    /// un documento sin texto (un escaneo) o ilegible no se compara.
    fn text(&mut self) -> Result<(), Stop> {
        let Some(reader) = self.reader else { return Ok(()) };
        for d in self.plan.docs {
            self.check_stop()?;
            let Ok(out) = reader.page_text(self.plan.pdf, self.open_pw, d.lot_page, TEXT_CHARS * 4) else { continue };
            let Ok(src) = reader.page_text(d.path, d.password, d.src_page, TEXT_CHARS * 4) else { continue };
            if letters(&src, 1).is_empty() {
                continue;
            }
            if text_similarity(&out, &src) < TEXT_MATCH {
                self.notes.push(Msg::new("engine.verify.text").with("name", &d.title));
            }
        }
        Ok(())
    }

    /// La hoja índice tiene las páginas esperadas y cada documento aparece en ella.
    fn index(&mut self) -> Result<(), Stop> {
        if self.plan.index_pages == 0 {
            return Ok(());
        }
        let bad = || Stop::Failed(Msg::new("engine.verify.index"));
        if self.plan.index_pages != crate::indexsheet::page_count(self.plan.docs.len()) {
            return Err(bad());
        }
        let Some(reader) = self.reader else { return Ok(()) };
        let mut sheet = String::new();
        for p in 1..=self.plan.index_pages {
            self.check_stop()?;
            match reader.page_text(self.plan.pdf, self.open_pw, p, 100_000) {
                Ok(t) => sheet.push_str(&t),
                Err(_) => {
                    self.skip("PDFium");
                    return Ok(());
                }
            }
        }
        let haystack: String = letters(&sheet, usize::MAX).into_iter().collect();
        for d in self.plan.docs {
            // La hoja escribe en WinAnsi (lo que no tiene sale «?») y recorta nombres largos: se busca el comienzo en letras ASCII.
            let head: String = d.title.chars().filter(char::is_ascii_alphanumeric).flat_map(char::to_lowercase).take(12).collect();
            if head.len() >= 3 && !haystack.contains(&head) {
                return Err(bad());
            }
        }
        Ok(())
    }

    /// Cifrado: con la clave abre y tiene las páginas; sin ella no abre. (Ya se comprobó al cifrar; el nivel completo lo repite sobre el archivo final.)
    fn encrypted(&mut self) -> Result<(), Stop> {
        let Some(spec) = self.plan.encrypt else { return Ok(()) };
        match self.merger.verify_encrypted(self.plan.pdf, spec, self.plan.expected_pages) {
            Ok(()) => Ok(()),
            Err(e) if unavailable(&e) => {
                self.skip("qpdf");
                Ok(())
            }
            Err(EngineError::Cancelled) => Err(Stop::Cancelled),
            Err(_) => Err(Stop::Failed(Msg::new("engine.verify.encrypted"))),
        }
    }

    fn run(&mut self) -> Result<(), Stop> {
        let (total, level) = (self.plan.expected_pages, self.plan.level);
        self.check_stop()?;
        self.structure()?;
        self.page_count()?;
        self.bookmarks()?;
        let mut edges = vec![1];
        if total > 1 {
            edges.push(total);
        }
        self.render(&edges, EDGE_WIDTH)?;
        if level == VerifyLevel::Full {
            let (pages, sampled) = pages_to_render(total, self.plan.exhaustive);
            if sampled {
                self.notes.push(Msg::new("engine.verify.sampled").with("pages", pages.len()));
            }
            self.render(&pages, FULL_WIDTH)?;
            self.text()?;
            self.index()?;
            self.encrypted()?;
        }
        Ok(())
    }
}

/// Verifica el lote `plan.pdf` según `plan.level`. `Fast` no hace nada. Nunca modifica el archivo.
pub fn verify(plan: &VerifyPlan, merger: &dyn PdfMerger, reader: Option<&dyn PdfReader>, cancel: &AtomicBool) -> VerifyOutcome {
    verify_at(plan, merger, reader, cancel, &Instant::now, BUDGET)
}

/// Como `verify` con el reloj y el plazo inyectados (las pruebas no esperan 120 s).
pub fn verify_at(plan: &VerifyPlan, merger: &dyn PdfMerger, reader: Option<&dyn PdfReader>, cancel: &AtomicBool, clock: &dyn Fn() -> Instant, budget: Duration) -> VerifyOutcome {
    if plan.level == VerifyLevel::Fast {
        return VerifyOutcome { level_done: Verified::Fast, notes: Vec::new(), failed: None, cancelled: false };
    }
    let mut ctx = Ctx {
        plan,
        merger,
        reader,
        cancel,
        clock,
        deadline: clock() + budget,
        open_pw: plan.encrypt.and_then(|e| e.user.as_ref()).map(Secret::expose),
        notes: Vec::new(),
        partial: false,
    };
    let result = ctx.run();
    let wanted = if plan.level == VerifyLevel::Full { Verified::Full } else { Verified::Standard };
    let mut out = VerifyOutcome { level_done: wanted, notes: std::mem::take(&mut ctx.notes), failed: None, cancelled: false };
    match result {
        Ok(()) if ctx.partial => out.level_done = Verified::Partial,
        Ok(()) => {}
        Err(Stop::Failed(m)) => {
            out.level_done = Verified::Failed;
            out.failed = Some(m);
        }
        Err(Stop::Cancelled) => out.cancelled = true,
        Err(Stop::TimedOut) => {
            out.level_done = Verified::Partial;
            out.notes.push(Msg::new("engine.verify.timeout"));
        }
    }
    out
}

#[cfg(test)]
#[path = "verify_tests.rs"]
mod tests;
