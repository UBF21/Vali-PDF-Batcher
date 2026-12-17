//! Argumentos de línea de comandos e instancia única (spec E): `Vali-PDF-Batcher.exe [opciones] [--] [ruta ...]`.
//!
//! Los argumentos son **entrada no confiable** (cualquier proceso del usuario puede lanzar la app): aquí solo se leen y se validan;
//! nunca se ejecuta nada ni se inicia una unión. Lo que sobrevive se entrega a la interfaz como un `LaunchRequest` que solo **añade**
//! documentos a la lista (y puede proponer destino y perfil). Este módulo es puro (sin Tauri): el pegamento vive en `lib.rs`.
use crate::i18n::Msg;
use crate::pathsafe::{self, Kind};
use crate::scan;
use serde::Serialize;
use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Rutas como mucho por entrega (spec E §2); el exceso se ignora con aviso.
pub const MAX_PATHS: usize = 5_000;
/// Caracteres de línea de órdenes que se leen (el tope práctico de Windows); lo que sigue se ignora con aviso.
pub const MAX_LINE: usize = 32_000;
/// Largo máximo de una ruta (el de las rutas extendidas de Windows).
pub const MAX_PATH_CHARS: usize = 32_767;
/// Ventana para agrupar varias ejecuciones seguidas («Abrir con» con muchos archivos) en una sola entrega.
pub const COALESCE: Duration = Duration::from_millis(300);
/// Lo que se muestra como mucho de un texto recibido (opción desconocida, perfil, destino) dentro de un aviso.
const MAX_SHOWN: usize = 120;

/// Argumentos separados en rutas y opciones, sin tocar el disco.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Parsed {
    pub paths: Vec<OsString>,
    pub dest: Option<OsString>,
    pub profile: Option<String>,
    /// Opciones no reconocidas (solo el nombre: nunca el valor tras `=`, que podría ser una contraseña).
    pub unknown: Vec<String>,
    /// `--dest`/`--profile` sin valor.
    pub missing_value: Vec<String>,
    /// Argumentos que no caben (más de `MAX_PATHS` rutas o más de `MAX_LINE` caracteres).
    pub over_limit: usize,
}

/// Por qué se ignoró una ruta (la interfaz traduce cada motivo: `launch.reason.*`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Missing,
    Remote,
    Relative,
    NotPdf,
    Link,
    TooMany,
    InvalidName,
}

/// Cuántas rutas se ignoraron por un motivo.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ignored {
    pub reason: Reason,
    pub count: u32,
}

/// Lo que llega a la interfaz, ya validado: rutas locales existentes (PDF por firma o carpetas), destino y perfil propuestos,
/// recuentos de lo ignorado y avisos con código (se traducen al idioma actual de la interfaz).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchRequest {
    pub paths: Vec<String>,
    pub dest: Option<String>,
    pub profile: Option<String>,
    pub ignored: Vec<Ignored>,
    pub notices: Vec<Msg>,
}

enum Arg<'a> {
    EndOfOptions,
    Option(&'a str),
    Path,
}

type Rest<'a> = std::iter::Peekable<std::slice::Iter<'a, OsString>>;

fn kind_of(arg: &OsStr, only_paths: bool) -> Arg<'_> {
    if only_paths {
        return Arg::Path;
    }
    match arg.to_str() {
        Some("--") => Arg::EndOfOptions,
        Some(t) if t.starts_with('-') => Arg::Option(t),
        _ => Arg::Path,
    }
}

/// Cuántos argumentos caben en `MAX_LINE` caracteres (UTF-16, como cuenta Windows, más un separador cada uno).
fn within_line(args: &[OsString]) -> usize {
    let mut total = 0usize;
    args.iter()
        .position(|a| {
            total += a.to_string_lossy().encode_utf16().count() + 1;
            total > MAX_LINE
        })
        .unwrap_or(args.len())
}

/// Un texto recibido, recortado y sin caracteres de control, para mostrarlo en un aviso.
fn shown(text: &str) -> String {
    let clean: String = text.chars().filter(|c| !c.is_control()).collect();
    if clean.chars().count() <= MAX_SHOWN {
        return clean;
    }
    format!("{}…", clean.chars().take(MAX_SHOWN).collect::<String>())
}

fn push_unique(list: &mut Vec<String>, item: String) {
    if !list.contains(&item) {
        list.push(item);
    }
}

/// El valor de una opción es el argumento siguiente, salvo que parezca otra opción (`--dest --profile x`: a `--dest` le falta).
fn next_value(rest: &mut Rest) -> Option<OsString> {
    let looks_like_option = rest.peek().and_then(|a| a.to_str()).is_some_and(|t| t.starts_with("--"));
    if looks_like_option {
        return None;
    }
    rest.next().cloned()
}

fn take_option(p: &mut Parsed, text: &str, rest: &mut Rest) {
    let (name, inline) = match text.split_once('=') {
        Some((n, v)) => (n, Some(OsString::from(v))),
        None => (text, None),
    };
    let name = name.to_ascii_lowercase();
    if name != "--dest" && name != "--profile" {
        push_unique(&mut p.unknown, shown(&name));
        return;
    }
    match inline.or_else(|| next_value(rest)).filter(|v| !v.is_empty()) {
        None => push_unique(&mut p.missing_value, name),
        Some(v) if name == "--dest" => p.dest = Some(v),
        Some(v) => p.profile = Some(shown(v.to_string_lossy().trim())),
    }
}

impl Parsed {
    fn push_path(&mut self, arg: &OsString) {
        if self.paths.len() >= MAX_PATHS {
            self.over_limit += 1;
        } else {
            self.paths.push(arg.clone());
        }
    }
}

/// Separa los argumentos (sin el ejecutable) en rutas y opciones. Repetir `--dest` o `--profile`: cuenta el último.
pub fn parse_args(args: &[OsString]) -> Parsed {
    let fit = within_line(args);
    let mut p = Parsed { over_limit: args.len() - fit, ..Parsed::default() };
    let mut rest = args[..fit].iter().peekable();
    let mut only_paths = false;
    while let Some(arg) = rest.next() {
        match kind_of(arg, only_paths) {
            Arg::EndOfOptions => only_paths = true,
            Arg::Option(text) => take_option(&mut p, text, &mut rest),
            Arg::Path => p.push_path(arg),
        }
    }
    p
}

/// Paso 1 (texto): Unicode válido, sin controles, sin el carácter de sustitución (nombre no Unicode reenviado por otra instancia)
/// y no más largo que una ruta de Windows. `"C:\Mi carpeta\"` llega como `C:\Mi carpeta"` (la barra escapa la comilla): se corrige.
fn check_text(raw: &OsStr) -> Result<String, Reason> {
    let text = raw.to_str().ok_or(Reason::InvalidName)?;
    let text = text.strip_suffix('"').unwrap_or(text);
    let bad = text.is_empty() || text.chars().any(|c| c.is_control() || c == '\u{FFFD}') || text.encode_utf16().count() > MAX_PATH_CHARS;
    if bad {
        return Err(Reason::InvalidName);
    }
    Ok(text.to_owned())
}

/// Paso 2 (estructura, sin tocar el disco): absoluta, local, sin dispositivos, URL ni flujos alternativos.
fn check_structure(path: &Path) -> Result<(), Reason> {
    match pathsafe::structure_problem(path) {
        None => Ok(()),
        Some(Kind::Remote) => Err(Reason::Remote),
        Some(_) if !path.is_absolute() => Err(Reason::Relative),
        Some(_) if pathsafe::has_reserved_name(path) => Err(Reason::Remote),
        Some(_) => Err(Reason::InvalidName),
    }
}

/// Pasos 3 y 4: existe y su canónico sigue siendo local. Un enlace (propio o de un ancestro) que sale a la red es `Link`;
/// una unidad de red asignada (`Z:`) sin enlaces de por medio es `Remote`; lo que no se puede abrir cuenta como inexistente.
fn resolve(path: &Path) -> Result<PathBuf, Reason> {
    // Un enlace cuyo destino escrito ya es de red se rechaza leyendo el enlace, sin seguirlo (seguirlo contactaría con el servidor).
    if std::fs::read_link(path).is_ok_and(|t| pathsafe::is_remote_text(&t.to_string_lossy(), true)) {
        return Err(Reason::Link);
    }
    match pathsafe::resolve_local(path) {
        Ok(canon) => Ok(canon),
        Err(m) if m.code == "engine.cmd.linkRemote" => {
            let linked = matches!(pathsafe::classify(path), Kind::Link { .. }) || pathsafe::has_link_ancestor(path);
            Err(if linked { Reason::Link } else { Reason::Remote })
        }
        Err(_) => Err(Reason::Missing),
    }
}

/// Una ruta de documento o carpeta, validada en el orden normativo (spec E §4). Devuelve su forma canónica.
fn check_path(raw: &OsStr) -> Result<String, Reason> {
    let text = check_text(raw)?;
    let path = Path::new(&text);
    check_structure(path)?;
    let canon = resolve(path)?;
    if canon.is_file() && !scan::is_pdf(&canon) {
        return Err(Reason::NotPdf);
    }
    if !canon.is_file() && !canon.is_dir() {
        return Err(Reason::InvalidName);
    }
    canon.to_str().map(str::to_owned).ok_or(Reason::InvalidName)
}

/// `--dest`: absoluta, local, carpeta existente o creable (su carpeta padre existe); no crea nada.
fn check_dest(raw: &OsStr) -> Option<String> {
    let text = check_text(raw).ok()?;
    let path = Path::new(&text);
    check_structure(path).ok()?;
    let resolved = if path.exists() {
        pathsafe::resolve_local(path).ok().filter(|c| c.is_dir())?
    } else {
        path.parent().filter(|p| p.is_dir())?;
        pathsafe::resolve_for_write(path).ok()?
    };
    pathsafe::no_remote_ancestors(&resolved).ok()?;
    resolved.to_str().map(str::to_owned)
}

/// Valida lo separado por `parse_args`. Las rutas duplicadas (misma ruta sin distinguir mayúsculas) entran una vez.
pub fn validate(p: Parsed) -> LaunchRequest {
    let mut req = LaunchRequest::default();
    let mut valid = Vec::with_capacity(p.paths.len());
    for raw in &p.paths {
        match check_path(raw) {
            Ok(path) => valid.push(path),
            Err(reason) => req.ignore(reason, 1),
        }
    }
    req.add_paths(valid);
    req.ignore(Reason::TooMany, p.over_limit);
    if let Some(d) = &p.dest {
        match check_dest(d) {
            Some(dest) => req.dest = Some(dest),
            None => req.notices.push(Msg::new("engine.launch.destRejected").with("path", shown(&d.to_string_lossy()))),
        }
    }
    req.profile = p.profile;
    req.notices.extend(p.unknown.iter().map(|o| Msg::new("engine.launch.unknownOption").with("option", o)));
    req.notices.extend(p.missing_value.iter().map(|o| Msg::new("engine.launch.missingValue").with("option", o)));
    req
}

impl LaunchRequest {
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    fn ignore(&mut self, reason: Reason, n: usize) {
        if n == 0 {
            return;
        }
        let n = u32::try_from(n).unwrap_or(u32::MAX);
        match self.ignored.iter_mut().find(|i| i.reason == reason) {
            Some(i) => i.count = i.count.saturating_add(n),
            None => self.ignored.push(Ignored { reason, count: n }),
        }
        self.ignored.sort_by_key(|i| i.reason);
    }

    /// Añade las rutas que no estaban (misma clave que la lista de la interfaz) mientras quepan; el exceso cuenta como `TooMany`.
    fn add_paths(&mut self, paths: Vec<String>) {
        let mut seen: HashSet<String> = self.paths.iter().map(|p| scan::dedup_key(p)).collect();
        let mut over = 0;
        for path in paths {
            if !seen.insert(scan::dedup_key(&path)) {
                continue;
            }
            if self.paths.len() >= MAX_PATHS {
                over += 1;
                continue;
            }
            self.paths.push(path);
        }
        self.ignore(Reason::TooMany, over);
    }

    /// Junta otra entrega: rutas sin duplicar y con tope, recuentos sumados, avisos sin repetir; destino y perfil, los más recientes.
    pub fn merge(&mut self, other: LaunchRequest) {
        self.add_paths(other.paths);
        for i in other.ignored {
            self.ignore(i.reason, i.count as usize);
        }
        if other.dest.is_some() {
            self.dest = other.dest;
        }
        if other.profile.is_some() {
            self.profile = other.profile;
        }
        for n in other.notices {
            if !self.notices.contains(&n) {
                self.notices.push(n);
            }
        }
    }
}

/// Una ráfaga larga (cientos de «Abrir con») se entrega como mucho a los 3 s de empezar, aunque sigan llegando ejecuciones.
pub const COALESCE_MAX: Duration = Duration::from_secs(3);

/// Agrupa las ejecuciones que llegan seguidas: se entrega cuando pasan `COALESCE` sin ninguna nueva (o `COALESCE_MAX` desde la
/// primera). El reloj se pasa desde fuera (probado sin esperar).
#[derive(Debug, Default)]
pub struct Coalescer {
    /// Primera y última ejecución de la ráfaga en curso.
    burst: Option<(Instant, Instant)>,
    raw: Vec<Vec<OsString>>,
    held: usize,
    dropped: usize,
}

impl Coalescer {
    /// Guarda los argumentos de una ejecución; `true` = no había una entrega programada y hay que programarla (un solo hilo por ráfaga).
    pub fn push(&mut self, args: Vec<OsString>, now: Instant) -> bool {
        if self.held + args.len() > MAX_PATHS * 2 {
            self.dropped += args.len();
        } else {
            self.held += args.len();
            self.raw.push(args);
        }
        let arm = self.burst.is_none();
        let first = self.burst.map_or(now, |(first, _)| first);
        self.burst = Some((first, now));
        arm
    }

    /// Lo que falta para entregar (`None` si no hay nada programado; cero si ya toca).
    pub fn remaining(&self, now: Instant) -> Option<Duration> {
        self.burst.map(|(first, last)| {
            let due = (last + COALESCE).min(first + COALESCE_MAX);
            due.saturating_duration_since(now)
        })
    }

    /// Saca lo acumulado (sin validar: eso se hace fuera del candado) y desarma.
    pub fn take(&mut self) -> (Vec<Vec<OsString>>, usize) {
        self.burst = None;
        self.held = 0;
        (std::mem::take(&mut self.raw), std::mem::take(&mut self.dropped))
    }
}

/// Valida una ráfaga de ejecuciones como una sola entrega.
pub fn validate_all(raw: Vec<Vec<OsString>>, dropped: usize) -> LaunchRequest {
    let mut req = LaunchRequest::default();
    for args in raw {
        req.merge(validate(parse_args(&args)));
    }
    req.ignore(Reason::TooMany, dropped);
    req
}

#[derive(Default)]
struct LaunchState {
    pending: LaunchRequest,
    coalescer: Coalescer,
}

/// Estado compartido: la solicitud pendiente (la interfaz la consume UNA vez con `take`) y la ráfaga en curso.
#[derive(Default)]
pub struct Launch(Mutex<LaunchState>);

impl Launch {
    fn lock(&self) -> MutexGuard<'_, LaunchState> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Devuelve y vacía la solicitud pendiente.
    pub fn take(&self) -> LaunchRequest {
        std::mem::take(&mut self.lock().pending)
    }

    pub fn add(&self, req: LaunchRequest) {
        self.lock().pending.merge(req);
    }

    pub fn push_raw(&self, args: Vec<OsString>, now: Instant) -> bool {
        self.lock().coalescer.push(args, now)
    }

    pub fn remaining(&self, now: Instant) -> Option<Duration> {
        self.lock().coalescer.remaining(now)
    }

    pub fn take_raw(&self) -> (Vec<Vec<OsString>>, usize) {
        self.lock().coalescer.take()
    }
}

#[cfg(test)]
#[path = "launch_tests.rs"]
mod tests;
