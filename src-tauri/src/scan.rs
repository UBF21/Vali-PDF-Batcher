use crate::pathsafe::{self, Kind};
use crate::retry::{self, WaitBudget};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

fn has_pdf_extension(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

pub fn is_pdf(path: &Path) -> bool {
    is_pdf_with(path, &WaitBudget::standard())
}

/// Como `is_pdf`; las esperas por un archivo en uso se descuentan de `budget` (compartido por todo un recorrido).
fn is_pdf_with(path: &Path, budget: &WaitBudget) -> bool {
    // Un archivo solo en la nube no se lee (leerlo lo descargaría): se reconoce por su extensión y el análisis lo avisa.
    if crate::cloud::is_cloud_only(path) {
        return has_pdf_extension(path);
    }
    let mut f = match retry::open_read(path, None, Some(budget)) {
        Ok(f) => f,
        // Abierto por otro programa tras los reintentos: no se descarta en silencio; el análisis lo marca «en uso».
        Err(e) => return retry::is_transient_lock_for(&e, path) && has_pdf_extension(path),
    };
    let mut buf = [0u8; 1024];
    let n = f.read(&mut buf).unwrap_or(0);
    buf[..n].windows(5).any(|w| w == b"%PDF-")
}

/// Clave para detectar el mismo archivo: en Windows las rutas no distinguen mayúsculas y aceptan `/` y `\`.
pub fn dedup_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_lowercase()
    } else {
        path.to_string()
    }
}

/// Clave normalizada -> ruta tal como se recibió (gana la primera vez que aparece).
type Found = BTreeMap<String, String>;

/// Estado de un recorrido: lo hallado, los enlaces omitidos dentro de carpetas y el presupuesto de espera por archivos en uso.
struct Walk {
    found: Found,
    skipped_links: u32,
    budget: WaitBudget,
}

fn walk(dir: &Path, recursive: bool, w: &mut Walk) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        // `file_type` no sigue enlaces simbólicos ni *junctions*: no se sale de la carpeta elegida (spec §14). Se cuentan para avisar.
        match e.file_type() {
            Ok(t) if t.is_symlink() => w.skipped_links += 1,
            Ok(t) if t.is_dir() => {
                if recursive {
                    walk(&p, recursive, w);
                }
            }
            Ok(t) if t.is_file() && is_pdf_with(&p, &w.budget) => {
                let s = p.to_string_lossy().into_owned();
                w.found.entry(dedup_key(&s)).or_insert(s);
            }
            _ => {}
        }
    }
}

/// Lo que dio recorrer lo que la persona soltó o eligió.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Expanded {
    pub paths: Vec<String>,
    /// Enlaces simbólicos y *junctions* encontrados DENTRO de carpetas recibidas: no se siguieron.
    pub skipped_links: u32,
    /// Entradas explícitas que son enlaces a un recurso de red o dispositivo: se rechazaron.
    pub rejected_links: u32,
}

/// Una entrada explícita, lista para trabajar: su ruta canónica si es un enlace (o cuelga de uno) y es local.
enum Entry {
    Use(PathBuf),
    Rejected,
    Ignore,
}

fn explicit_entry(raw: &str) -> Entry {
    let p = Path::new(raw);
    match pathsafe::classify(p) {
        Kind::Link { target_local: false } | Kind::Remote => return Entry::Rejected,
        Kind::Invalid => return Entry::Ignore,
        Kind::Link { target_local: true } => return pathsafe::resolve_local(p).map_or(Entry::Rejected, Entry::Use),
        Kind::Plain => {}
    }
    // Un archivo o carpeta que cuelga de un enlace se resuelve y se revalida igual (un enlace de un ancestro a un recurso de red se rechaza).
    if pathsafe::has_link_ancestor(p) {
        return pathsafe::resolve_local(p).map_or(Entry::Rejected, Entry::Use);
    }
    Entry::Use(p.to_path_buf())
}

/// Con subcarpetas (lo habitual).
pub fn expand_paths(paths: &[String]) -> Vec<String> {
    expand_paths_opts(paths, true)
}

/// `recursive` = false: de una carpeta solo se toman los PDF que están directamente en ella.
pub fn expand_paths_opts(paths: &[String], recursive: bool) -> Vec<String> {
    expand_counting(paths, recursive).paths
}

/// Como `expand_paths_opts`, y cuenta los enlaces omitidos y los rechazados (P9). Las entradas explícitas que son enlaces locales se
/// resuelven a su ruta canónica; dentro de las carpetas ningún enlace se sigue.
pub fn expand_counting(paths: &[String], recursive: bool) -> Expanded {
    let mut w = Walk { found: Found::new(), skipped_links: 0, budget: WaitBudget::standard() };
    let mut rejected_links = 0;
    for raw in paths {
        let entry = match explicit_entry(raw) {
            Entry::Use(p) => p,
            Entry::Rejected => {
                rejected_links += 1;
                continue;
            }
            Entry::Ignore => continue,
        };
        if entry.is_dir() {
            walk(&entry, recursive, &mut w);
        } else if entry.is_file() && is_pdf_with(&entry, &w.budget) {
            // Sin enlaces de por medio se conserva el texto recibido (mayúsculas y separadores tal como los dio la persona).
            let shown = if entry == Path::new(raw) { raw.clone() } else { entry.to_string_lossy().into_owned() };
            w.found.entry(dedup_key(&shown)).or_insert(shown);
        }
    }
    Expanded { paths: w.found.into_values().collect(), skipped_links: w.skipped_links, rejected_links }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> String {
        let p = dir.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn detects_by_signature_not_extension() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "sin_extension", b"%PDF-1.7\n...");
        let b = write(t.path(), "falso.pdf", b"no soy un pdf");
        assert!(is_pdf(Path::new(&a)));
        assert!(!is_pdf(Path::new(&b)));
    }

    #[test]
    fn signature_may_follow_a_short_header() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "x.pdf", b"\xEF\xBB\xBF\n%PDF-1.4");
        assert!(is_pdf(Path::new(&a)));
    }

    #[test]
    fn expands_folders_recursively_and_dedups() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"%PDF-1.4");
        write(t.path(), "sub/b.pdf", b"%PDF-1.4");
        write(t.path(), "sub/nota.txt", b"hola");
        let got = expand_paths(&[t.path().to_string_lossy().into_owned(), a.clone()]);
        assert_eq!(got.len(), 2);
        assert!(got.contains(&a));
        assert!(got.iter().any(|p| p.ends_with("b.pdf")));
    }

    #[test]
    fn without_subfolders_only_the_top_level_is_taken() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "a.pdf", b"%PDF-1.4");
        write(t.path(), "sub/b.pdf", b"%PDF-1.4");
        write(t.path(), "sub/hondo/c.pdf", b"%PDF-1.4");
        let dir = t.path().to_string_lossy().into_owned();
        assert_eq!(expand_paths_opts(std::slice::from_ref(&dir), false), vec![a]);
        assert_eq!(expand_paths_opts(&[dir], true).len(), 3);
    }

    #[test]
    fn a_file_given_directly_is_taken_even_without_subfolders() {
        let t = tempdir().unwrap();
        let b = write(t.path(), "sub/b.pdf", b"%PDF-1.4");
        assert_eq!(expand_paths_opts(std::slice::from_ref(&b), false), vec![b.clone()]);
    }

    #[cfg(windows)]
    #[test]
    fn the_same_file_with_another_case_or_separator_is_not_listed_twice() {
        let t = tempdir().unwrap();
        let a = write(t.path(), "Informe.PDF", b"%PDF-1.4");
        let upper = a.to_uppercase();
        let slashes = a.replace('\\', "/");
        let got = expand_paths(&[a.clone(), upper, slashes]);
        assert_eq!(got, vec![a], "el mismo archivo se añadió varias veces");
    }

    #[test]
    fn missing_paths_are_ignored() {
        assert!(expand_paths(&["no/existe.pdf".into()]).is_empty());
    }

    #[cfg(windows)]
    fn mklink_junction(link: &Path, target: &Path) -> bool {
        std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(target).output().is_ok_and(|o| o.status.success())
    }

    /// Una carpeta con un PDF normal, un enlace simbólico a un PDF de fuera y una *junction* a otra carpeta con PDF.
    /// Devuelve (carpeta elegida, PDF normal, cuántos enlaces se pudieron crear); `None` si no hay privilegio para el enlace de archivo.
    #[cfg(windows)]
    fn folder_with_links(t: &Path) -> Option<(PathBuf, String, u32)> {
        let outside = write(t, "fuera/ajeno.pdf", b"%PDF-1.4");
        write(t, "otra/dentro.pdf", b"%PDF-1.4");
        let chosen = t.join("elegida");
        let own = write(&chosen, "propio.pdf", b"%PDF-1.4");
        let mut links = 0;
        if std::os::windows::fs::symlink_file(&outside, chosen.join("enlace.pdf")).is_ok() {
            links += 1;
        } else {
            eprintln!("SALTADA: sin privilegio para symlink_file");
        }
        if mklink_junction(&chosen.join("union"), &t.join("otra")) {
            links += 1;
        }
        (links > 0).then_some((chosen, own, links))
    }

    #[cfg(windows)]
    #[test]
    fn links_inside_a_chosen_folder_are_not_followed_and_are_counted() {
        let t = tempdir().unwrap();
        let Some((chosen, own, links)) = folder_with_links(t.path()) else { return };
        let got = expand_counting(&[chosen.to_string_lossy().into_owned()], true);
        assert_eq!(got.paths, vec![own], "ni el enlace al PDF ni la junction entran: {got:?}");
        assert_eq!(got.skipped_links, links);
        assert_eq!(got.rejected_links, 0);
    }

    #[cfg(windows)]
    #[test]
    fn a_link_given_explicitly_enters_with_its_canonical_path() {
        let t = tempdir().unwrap();
        let outside = write(t.path(), "fuera/ajeno.pdf", b"%PDF-1.4");
        let link = t.path().join("atajo.pdf");
        if std::os::windows::fs::symlink_file(&outside, &link).is_err() {
            eprintln!("SALTADA: sin privilegio para symlink_file");
            return;
        }
        let got = expand_counting(&[link.to_string_lossy().into_owned()], true);
        let canonical = pathsafe::resolve_local(Path::new(&outside)).unwrap().to_string_lossy().into_owned();
        assert_eq!(got.paths, vec![canonical]);
        assert_eq!((got.skipped_links, got.rejected_links), (0, 0));
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_given_explicitly_is_walked_through_its_target() {
        let t = tempdir().unwrap();
        write(t.path(), "real/uno.pdf", b"%PDF-1.4");
        let link = t.path().join("atajo");
        if !mklink_junction(&link, &t.path().join("real")) {
            eprintln!("SALTADA: no se pudo crear la junction");
            return;
        }
        let got = expand_counting(&[link.to_string_lossy().into_owned()], true);
        assert_eq!(got.paths.len(), 1);
        assert!(got.paths[0].ends_with("uno.pdf") && !got.paths[0].contains("atajo"), "{got:?}");
    }

    #[test]
    fn explicit_remote_paths_are_rejected_and_counted_not_listed() {
        let got = expand_counting(&[r"\\srv\comparte\a.pdf".into(), "//srv/x/b.pdf".into()], true);
        assert!(got.paths.is_empty());
        assert_eq!(got.rejected_links, 2);
    }

    #[cfg(windows)]
    #[test]
    fn a_pdf_held_open_by_another_program_is_listed_so_analysis_can_mark_it_in_use() {
        use std::os::windows::fs::OpenOptionsExt;
        let t = tempdir().unwrap();
        let p = write(t.path(), "escaneando.pdf", b"%PDF-1.4");
        let _held = fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap();
        assert_eq!(expand_paths(std::slice::from_ref(&p)), vec![p.clone()]);
        // Sin extensión .pdf no se puede saber qué es: no se lista.
        let q = write(t.path(), "datos.bin", b"%PDF-1.4");
        let _held2 = fs::OpenOptions::new().read(true).share_mode(0).open(&q).unwrap();
        assert!(expand_paths(&[q]).is_empty());
    }
}
