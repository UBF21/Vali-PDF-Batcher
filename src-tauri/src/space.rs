//! Estimación de espacio libre en disco (P7).

use crate::i18n::Locale;
use std::path::{Path, PathBuf};

/// Primer ancestro (o la propia ruta) que existe.
fn first_existing(dir: &Path) -> Option<PathBuf> {
    dir.ancestors().find(|a| !a.as_os_str().is_empty() && a.exists()).map(Path::to_path_buf)
}

/// Bytes disponibles para el usuario en el volumen de `dir` (sube al primer ancestro existente); `None` si no se sabe.
pub fn free_bytes(dir: &Path) -> Option<u64> {
    let existing = first_existing(dir)?;
    free_bytes_of_existing(&existing)
}

#[cfg(windows)]
fn free_bytes_of_existing(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    if wide[..wide.len() - 1].contains(&0) {
        return None;
    }
    let mut avail: u64 = 0;
    // SAFETY: `wide` es una cadena UTF-16 terminada en NUL (sin NUL interiores, comprobado arriba) y vive
    // durante la llamada; `avail` es un `u64` válido y escribible; las dos salidas restantes son opcionales
    // y se pasan nulas, como permite la API.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(avail)
}

#[cfg(not(windows))]
fn free_bytes_of_existing(_dir: &Path) -> Option<u64> {
    None
}

/// Identificador del volumen de `dir` («C:» o `\\SERVIDOR\RECURSO`), en mayúsculas; vacío si no se puede.
pub fn volume_key(dir: &Path) -> String {
    use std::path::{Component, Prefix};
    let Some(abs) = first_existing(dir).and_then(|p| std::path::absolute(p).ok()) else { return String::new() };
    match abs.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::Disk(l) | Prefix::VerbatimDisk(l) => format!("{}:", char::from(l).to_ascii_uppercase()),
            Prefix::UNC(s, r) | Prefix::VerbatimUNC(s, r) => {
                format!(r"\\{}\{}", s.to_string_lossy(), r.to_string_lossy()).to_uppercase()
            }
            _ => String::new(),
        },
        _ => String::new(),
    }
}

/// «1,5 MB» (es) / «1.5 MB» (en); base 1024, unidades B a TB, 1 decimal desde KB.
pub fn human(bytes: u64, locale: Locale) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let (mut v, mut i) = (bytes as f64, 0usize);
    while v >= 1024.0 && i < UNITS.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    if i == 0 {
        return format!("{bytes} B");
    }
    format!("{v:.1}").replace('.', &locale.decimal().to_string()) + " " + UNITS[i]
}

/// Origen de la medición de espacio libre (inyectable en pruebas).
pub trait Space: Send + Sync {
    fn free_bytes(&self, dir: &Path) -> Option<u64>;
}

/// Medición real del sistema.
pub struct RealSpace;

impl Space for RealSpace {
    fn free_bytes(&self, dir: &Path) -> Option<u64> {
        free_bytes(dir)
    }
}

/// Doble de pruebas: siempre devuelve el mismo valor.
pub struct FixedSpace(pub Option<u64>);

impl Space for FixedSpace {
    fn free_bytes(&self, _dir: &Path) -> Option<u64> {
        self.0
    }
}

/// No cabe: se necesitan `needed` bytes y hay `free`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpaceShort {
    pub needed: u64,
    pub free: u64,
}

/// `Ok` si cabe o si el espacio es desconocido (desconocido no bloquea).
pub fn ensure_fits(space: &dyn Space, dir: &Path, needed: u64) -> Result<(), SpaceShort> {
    match space.free_bytes(dir) {
        Some(free) if free < needed => Err(SpaceShort { needed, free }),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn carpeta_real_tiene_espacio() {
        let d = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        assert!(free_bytes(d.path()).unwrap() > 0);
        #[cfg(not(windows))]
        assert_eq!(free_bytes(d.path()), None);
    }

    #[cfg(windows)]
    #[test]
    fn inexistente_sube_al_ancestro() {
        let d = tempfile::tempdir().unwrap();
        assert!(free_bytes(&d.path().join("no").join("existe")).unwrap() > 0);
    }

    #[test]
    fn ruta_imposible_es_none() {
        assert_eq!(free_bytes(Path::new("")), None);
        assert_eq!(free_bytes(Path::new("a\0b")), None);
        assert_eq!(volume_key(Path::new("a\0b")), "");
    }

    #[cfg(windows)]
    #[test]
    fn volume_key_es_la_unidad_en_mayuscula() {
        let d = tempfile::tempdir().unwrap();
        let k = volume_key(&d.path().join("nueva"));
        assert_eq!(k.len(), 2);
        assert!(k.ends_with(':') && k.chars().next().unwrap().is_ascii_uppercase(), "{k}");
        assert_eq!(k, volume_key(d.path()));
    }

    #[test]
    fn human_es_y_en() {
        let mb = 1024 * 1024;
        let cases = [
            (0, "0 B", "0 B"),
            (1023, "1023 B", "1023 B"),
            (1024, "1,0 KB", "1.0 KB"),
            (1536, "1,5 KB", "1.5 KB"),
            (mb + mb / 2, "1,5 MB", "1.5 MB"),
            (3 * 1024 * mb + 512 * mb, "3,5 GB", "3.5 GB"),
            (2 * 1024 * 1024 * mb, "2,0 TB", "2.0 TB"),
        ];
        for (n, es, en) in cases {
            assert_eq!(human(n, Locale::Es), es);
            assert_eq!(human(n, Locale::En), en);
        }
    }

    #[test]
    fn ensure_fits_justo_falta_y_desconocido() {
        let p = Path::new("x");
        assert_eq!(ensure_fits(&FixedSpace(Some(100)), p, 100), Ok(()));
        assert_eq!(ensure_fits(&FixedSpace(Some(99)), p, 100), Err(SpaceShort { needed: 100, free: 99 }));
        assert_eq!(ensure_fits(&FixedSpace(None), p, u64::MAX), Ok(()));
        assert_eq!(RealSpace.free_bytes(Path::new("a\0b")), None);
    }
}
