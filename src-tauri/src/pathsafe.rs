//! Rutas seguras: una sola definición de «ruta local válida» para todo lo que toca el disco por orden de la interfaz
//! (destino, documentos, carpeta de originales, abrir, mostrar, exportar).
//!
//! Se decide en dos tiempos: primero la **estructura** del texto (UNC, dispositivos, URL, relativas, flujos alternativos,
//! nombres reservados) y después, si la ruta existe, el **canónico** del sistema, que se vuelve a validar: un enlace
//! simbólico o una *junction* que apunta a un recurso de red no puede colarse por parecer local.
use crate::i18n::Msg;
use std::path::{Component, Path, PathBuf};

/// Qué es una ruta, de forma conservadora.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Ruta local absoluta que no es un enlace.
    Plain,
    /// Enlace simbólico o *junction*; `target_local` dice si el destino real es local.
    Link { target_local: bool },
    /// Recurso de red, dispositivo o URL.
    Remote,
    /// Vacía, relativa, con flujos alternativos, nombre reservado de dispositivo o un enlace roto.
    Invalid,
}

/// ¿El texto es un recurso de red, un dispositivo o una URL? Con `allow_verbatim_local`, `\\?\C:\…` cuenta como local
/// (la forma que devuelve `canonicalize`); sin él, cualquier prefijo `\\` se rechaza (abrir/mostrar rutas de la interfaz).
pub fn is_remote_text(text: &str, allow_verbatim_local: bool) -> bool {
    let text = text.trim();
    if text.contains("://") {
        return true;
    }
    let verbatim_local = allow_verbatim_local
        && text.strip_prefix(r"\\?\").is_some_and(|rest| !rest.to_ascii_uppercase().starts_with("UNC\\") && has_drive(rest));
    (text.starts_with("\\\\") || text.starts_with("//")) && !verbatim_local
}

fn has_drive(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

/// Quita el prefijo `\\?\` solo cuando lo que sigue es una unidad (`X:\…`); un `\\?\UNC\…` o un volumen por GUID se conserva.
pub fn strip_verbatim(p: PathBuf) -> PathBuf {
    let text = p.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if has_drive(rest) => PathBuf::from(rest),
        _ => p,
    }
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4",
    "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn is_reserved_name(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    RESERVED.contains(&stem.as_str())
}

/// Algún componente de la ruta es un nombre reservado de dispositivo (`CON`, `NUL`, `COM1`…, también con extensión).
pub fn has_reserved_name(path: &Path) -> bool {
    path.components().filter_map(|c| if let Component::Normal(n) = c { n.to_str() } else { None }).any(is_reserved_name)
}

/// Defectos de la estructura que no dependen del disco. `None` = estructuralmente aceptable.
pub fn structure_problem(path: &Path) -> Option<Kind> {
    let text = path.to_string_lossy();
    if text.trim().is_empty() || text.contains('\0') {
        return Some(Kind::Invalid);
    }
    if is_remote_text(&text, true) {
        return Some(Kind::Remote);
    }
    if !path.is_absolute() {
        return Some(Kind::Invalid);
    }
    // Flujos alternativos de NTFS (`a.pdf:secreto`): tras la unidad no puede haber más «:».
    let rest = text.strip_prefix(r"\\?\").unwrap_or(&text);
    let after_drive = if has_drive(rest) { &rest[2..] } else { rest };
    if after_drive.contains(':') {
        return Some(Kind::Invalid);
    }
    if has_reserved_name(path) {
        return Some(Kind::Invalid);
    }
    None
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

/// Algún ancestro de `path` (no la propia ruta) que exista es un enlace simbólico o una *junction*.
pub fn has_link_ancestor(path: &Path) -> bool {
    path.ancestors().skip(1).filter(|a| !a.as_os_str().is_empty()).any(is_link)
}

/// Clasifica `path` (estructura primero; enlaces después, con el destino canónico revalidado).
pub fn classify(path: &Path) -> Kind {
    if let Some(problem) = structure_problem(path) {
        return problem;
    }
    if is_link(path) {
        return match path.canonicalize() {
            Err(_) => Kind::Invalid,
            Ok(canon) => Kind::Link { target_local: structure_problem(&canon).is_none() },
        };
    }
    Kind::Plain
}

fn reject(kind: Kind) -> Msg {
    match kind {
        Kind::Remote => Msg::new("engine.cmd.openRemote"),
        _ => Msg::new("engine.cmd.pathInvalid"),
    }
}

/// Ruta canónica de algo que **existe**, sin `\\?\` (salvo volúmenes sin letra), tras validar la estructura de lo recibido y la
/// del canónico (un enlace a un recurso de red se rechaza con `engine.cmd.linkRemote`).
pub fn resolve_local(path: &Path) -> Result<PathBuf, Msg> {
    if let Some(problem) = structure_problem(path) {
        return Err(reject(problem));
    }
    let canon = path.canonicalize().map_err(|e| crate::engine::classify::io_msg(&e))?;
    if let Some(problem) = structure_problem(&canon) {
        return Err(if problem == Kind::Remote { Msg::new("engine.cmd.linkRemote") } else { reject(problem) });
    }
    Ok(strip_verbatim(canon))
}

/// Como `resolve_local`, pero admite que la ruta aún no exista (carpeta de destino por crear): se resuelve el primer
/// ancestro existente y se le añade el resto. Un enlace en cualquier ancestro existente se sigue y se revalida.
pub fn resolve_for_write(path: &Path) -> Result<PathBuf, Msg> {
    if let Some(problem) = structure_problem(path) {
        return Err(reject(problem));
    }
    let mut missing: Vec<&std::ffi::OsStr> = Vec::new();
    let mut cur = path;
    loop {
        if cur.exists() {
            let mut base = match resolve_local(cur) {
                Ok(b) => b,
                // No se pudo canonizar (p. ej. una carpeta sin permiso de escritura niega abrirla): sin enlaces de por medio no hay nada que
                // seguir y se usa tal cual; el error real (permisos) lo dará la escritura, con su explicación.
                Err(m) if !m.code.starts_with("engine.cmd.") && !is_link(cur) && !has_link_ancestor(cur) => strip_verbatim(cur.to_path_buf()),
                Err(m) => return Err(m),
            };
            for part in missing.iter().rev() {
                base.push(part);
            }
            return Ok(base);
        }
        match (cur.file_name(), cur.parent()) {
            (Some(name), Some(parent)) => {
                missing.push(name);
                cur = parent;
            }
            // Ningún ancestro existe (p. ej. una unidad que no está): no hay nada que seguir; crear la carpeta dará el error real.
            _ => return Ok(path.to_path_buf()),
        }
    }
}

/// Ningún ancestro de `path` que exista es un recurso de red ni un enlace que salga a uno.
pub fn no_remote_ancestors(path: &Path) -> Result<(), Msg> {
    for anc in path.ancestors().filter(|a| !a.as_os_str().is_empty()) {
        if !anc.exists() {
            continue;
        }
        match classify(anc) {
            Kind::Remote | Kind::Link { target_local: false } => return Err(Msg::new("engine.cmd.linkRemote")),
            _ => {}
        }
    }
    Ok(())
}

fn norm(p: &Path) -> Vec<String> {
    strip_verbatim(p.to_path_buf())
        .components()
        .filter(|c| !matches!(c, Component::CurDir))
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

/// Las dos rutas son el mismo sitio por componentes (sin distinguir mayúsculas ni el prefijo `\\?\`), sin tocar el disco.
pub fn same_place(a: &Path, b: &Path) -> bool {
    norm(a) == norm(b)
}

/// `inner` está dentro de `outer` (o es la misma ruta). Comparación por componentes (no por prefijo de texto: `C:\ab` no está
/// dentro de `C:\a`), sin distinguir mayúsculas. Si existen, se comparan sus canónicos.
pub fn contained_in(inner: &Path, outer: &Path) -> bool {
    let resolve = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let (i, o) = (norm(&resolve(inner)), norm(&resolve(outer)));
    i.len() >= o.len() && i[..o.len()] == o[..]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structure_table() {
        let remote = [r"\\srv\comparte\x", "//srv/comparte/x", r"\\.\C:\x", r"\\?\UNC\srv\comparte\x", "https://x.test/a.pdf", "file://srv/a.pdf"];
        for t in remote {
            assert_eq!(classify(Path::new(t)), Kind::Remote, "{t}");
        }
        let invalid = ["", "a.pdf", r"sub\a.pdf", r"C:\x\a.pdf:secreto", r"C:\x\CON", r"C:\x\nul.pdf", r"C:\LPT1.txt", "C:\\x\0y"];
        for t in invalid {
            assert_eq!(classify(Path::new(t)), Kind::Invalid, "{t:?}");
        }
    }

    #[test]
    fn reserved_device_names_are_found_in_any_component() {
        assert!(has_reserved_name(Path::new(r"C:\x\CON")));
        assert!(has_reserved_name(Path::new(r"C:\nul.pdf\a.pdf")));
        assert!(!has_reserved_name(Path::new(r"C:\consola\a.pdf")));
    }

    #[test]
    fn local_forms_are_plain() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(classify(t.path()), Kind::Plain);
        let verbatim = PathBuf::from(format!(r"\\?\{}", t.path().display()));
        if cfg!(windows) {
            assert_eq!(classify(&verbatim), Kind::Plain);
        }
        // Una ruta que no existe sigue siendo estructuralmente válida.
        assert_eq!(classify(&t.path().join("nueva").join("a.pdf")), Kind::Plain);
    }

    #[test]
    fn remote_text_flags_only_what_each_caller_forbids() {
        assert!(is_remote_text(r"\\.\C:\x", true));
        assert!(!is_remote_text(r"\\?\C:\x", true));
        assert!(is_remote_text(r"\\?\C:\x", false), "abrir rechaza cualquier prefijo \\\\");
        assert!(is_remote_text(r"\\?\UNC\s\x", true));
        assert!(is_remote_text("a://b", true));
        assert!(!is_remote_text(r"C:\x", false));
    }

    #[test]
    fn strip_verbatim_only_for_drives() {
        assert_eq!(strip_verbatim(PathBuf::from(r"\\?\C:\a")), PathBuf::from(r"C:\a"));
        assert_eq!(strip_verbatim(PathBuf::from(r"\\?\UNC\s\a")), PathBuf::from(r"\\?\UNC\s\a"));
        assert_eq!(strip_verbatim(PathBuf::from(r"\\?\Volume{1234}\a")), PathBuf::from(r"\\?\Volume{1234}\a"));
        assert_eq!(strip_verbatim(PathBuf::from(r"C:\a")), PathBuf::from(r"C:\a"));
    }

    #[test]
    fn resolve_local_returns_a_canonical_path_without_the_prefix() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a.pdf");
        std::fs::write(&f, b"%PDF").unwrap();
        let r = resolve_local(&f).unwrap();
        assert!(!r.to_string_lossy().starts_with(r"\\?\"));
        assert!(r.is_file());
        assert!(resolve_local(&t.path().join("no-existe")).is_err());
        assert_eq!(resolve_local(Path::new(r"\\srv\x")).unwrap_err().code, "engine.cmd.openRemote");
        assert_eq!(resolve_local(Path::new("a.pdf")).unwrap_err().code, "engine.cmd.pathInvalid");
    }

    #[test]
    fn resolve_for_write_of_a_drive_that_does_not_exist_is_left_for_the_write_to_report() {
        // Ningún ancestro existe: no hay enlaces que seguir y el error real (unidad ausente) lo da crear la carpeta, no esta validación.
        let missing = Path::new(r"Q:\sin\unidad\salida");
        if !Path::new(r"Q:\\").exists() {
            assert_eq!(resolve_for_write(missing).unwrap(), missing);
        }
    }

    #[test]
    fn resolve_for_write_follows_the_first_existing_ancestor() {
        let t = tempfile::tempdir().unwrap();
        let want = t.path().canonicalize().unwrap();
        let r = resolve_for_write(&t.path().join("a").join("b")).unwrap();
        assert!(r.ends_with(Path::new("a").join("b")));
        assert!(contained_in(&r, &want));
        assert!(resolve_for_write(Path::new(r"\\srv\x")).is_err());
    }

    #[test]
    fn contained_in_compares_components_not_text() {
        assert!(contained_in(Path::new(r"C:\Datos\Sub\a.pdf"), Path::new(r"C:\Datos")));
        assert!(contained_in(Path::new(r"C:\Datos"), Path::new(r"C:\Datos")));
        assert!(contained_in(Path::new(r"c:\datos\sub"), Path::new(r"C:\DATOS")));
        assert!(!contained_in(Path::new(r"C:\DatosX\a.pdf"), Path::new(r"C:\Datos")));
        assert!(!contained_in(Path::new(r"D:\Datos\a.pdf"), Path::new(r"C:\Datos")));
    }

    #[cfg(windows)]
    fn mklink_junction(link: &Path, target: &Path) -> bool {
        std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .is_ok_and(|o| o.status.success())
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_to_a_local_folder_is_a_local_link_and_resolves_to_its_target() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let link = t.path().join("enlace");
        if !mklink_junction(&link, &real) {
            eprintln!("SALTADA: no se pudo crear la junction");
            return;
        }
        assert_eq!(classify(&link), Kind::Link { target_local: true });
        assert_eq!(resolve_local(&link).unwrap(), real.canonicalize().map(strip_verbatim).unwrap());
        // Un destino por crear dentro de la junction se escribe en la carpeta real.
        let w = resolve_for_write(&link.join("nueva")).unwrap();
        assert!(contained_in(&w, &real));
        assert!(!w.to_string_lossy().contains("enlace"));
        assert_eq!(no_remote_ancestors(&link.join("nueva")), Ok(()));
    }

    #[cfg(windows)]
    #[test]
    fn a_file_symlink_is_classified_or_skipped_without_privilege() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a.pdf");
        std::fs::write(&f, b"%PDF").unwrap();
        let link = t.path().join("l.pdf");
        if std::os::windows::fs::symlink_file(&f, &link).is_err() {
            eprintln!("SALTADA: sin privilegio para symlink_file");
            return;
        }
        assert_eq!(classify(&link), Kind::Link { target_local: true });
        // Un enlace roto es inválido (spec P9: «no existe»).
        std::fs::remove_file(&f).unwrap();
        assert_eq!(classify(&link), Kind::Invalid);
    }

    #[test]
    fn no_remote_ancestors_accepts_a_plain_local_tree() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(no_remote_ancestors(&t.path().join("x").join("y")), Ok(()));
    }
}
