//! Estimación de espacio libre en disco (P7).

use crate::i18n::Locale;
use crate::merge::{LotJob, MergeRequest, OriginalsMode};
use serde::Serialize;
use std::path::{Path, PathBuf};

const MB: u64 = 1024 * 1024;
/// Margen fijo por corrida en el volumen de destino.
const RUN_MARGIN: u64 = 64 * MB;
/// Los reportes CSV.
const REPORTS: u64 = 2 * MB;
/// Margen por lote en la comprobación durante la corrida.
const LOT_MARGIN: u64 = 16 * MB;

/// Lo que ocupa un lote al escribirse: sus originales con un 15 % de holgura (reescritura, marcadores, hoja índice).
fn with_headroom(bytes: u64) -> u64 {
    bytes.saturating_add(bytes.saturating_mul(15) / 100)
}

/// Peso de los originales de un lote: el del análisis o, si falta, el del disco.
pub fn lot_bytes(job: &LotJob) -> u64 {
    job.inputs.iter().map(crate::engine::MergeInput::est_bytes).fold(0, u64::saturating_add)
}

/// Espacio libre que se exige antes de empezar un lote (comprobación durante la corrida).
pub fn lot_needs(bytes: u64) -> u64 {
    with_headroom(bytes).saturating_add(LOT_MARGIN)
}

/// Lo que se necesita en un volumen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VolumeNeed {
    /// «C:» o `\\SERVIDOR\RECURSO`; vacío si no se pudo saber.
    pub volume: String,
    /// Una carpeta del volumen (para medir su espacio libre).
    pub dir: PathBuf,
    pub needed: u64,
}

/// Necesidad de espacio por volumen de una petición.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Needs(pub Vec<VolumeNeed>);

impl Needs {
    fn add(&mut self, dir: &Path, bytes: u64) {
        let volume = volume_key(dir);
        match self.0.iter_mut().find(|v| v.volume == volume) {
            Some(v) => v.needed = v.needed.saturating_add(bytes),
            None => self.0.push(VolumeNeed { volume, dir: dir.to_path_buf(), needed: bytes }),
        }
    }

    pub fn total(&self) -> u64 {
        self.0.iter().map(|v| v.needed).fold(0, u64::saturating_add)
    }
}

/// Cuánto espacio necesita unir `req` (spec P7), por volumen: en el de destino, los originales de cada lote × 1,15 más 64 MB de
/// margen y 2 MB de reportes; con lotes por tramos (más de uno), además el mayor de ellos (los intermedios); con `copiar`, los
/// originales en el volumen de «procesados»; con `mover`, solo los que cambian de volumen (en el mismo volumen mover no copia nada).
pub fn required_bytes(req: &MergeRequest, step_pages: u32, step_bytes: u64) -> Needs {
    let mut needs = Needs::default();
    let sizes: Vec<u64> = req.lots.iter().map(lot_bytes).collect();
    let mut dest = sizes.iter().map(|b| with_headroom(*b)).fold(RUN_MARGIN + REPORTS, u64::saturating_add);
    let chunked = req.lots.iter().zip(&sizes).filter(|(l, _)| crate::steps::chunk_inputs(&l.inputs, step_pages, step_bytes).len() > 1).map(|(_, b)| *b).max();
    dest = dest.saturating_add(chunked.unwrap_or(0));
    needs.add(&req.dest, dest);
    if req.originals != OriginalsMode::Keep {
        let target = crate::originals::originals_dir(req);
        let target_vol = volume_key(&target);
        // Un original dividido en piezas se copia (o mueve) una sola vez, entero.
        let mut seen = std::collections::HashSet::new();
        for i in req.lots.iter().flat_map(|l| l.inputs.iter()).filter(|i| seen.insert(i.path.as_path())) {
            let size = i.file_bytes();
            let moves_within = req.originals == OriginalsMode::Move && volume_key(i.path.parent().unwrap_or(&i.path)) == target_vol;
            if !moves_within {
                needs.add(&target, size);
            }
        }
    }
    needs
}

/// Resultado de comparar lo necesario con lo libre (lo que la interfaz consulta antes de unir).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceCheck {
    pub needed: u64,
    /// `None` = no se pudo medir: no bloquea.
    pub free: Option<u64>,
    pub volume: String,
    pub ok: bool,
    /// Menos del 5 % de lo necesario: no se ofrece «Unir de todos modos».
    pub critical: bool,
}

/// Compara cada volumen con su espacio libre y devuelve el que más falta (o el de destino, ya que todo cabe).
pub fn check(space: &dyn Space, needs: &Needs) -> SpaceCheck {
    let short = needs
        .0
        .iter()
        .filter_map(|v| space.free_bytes(&v.dir).filter(|f| *f < v.needed).map(|f| (v, f)))
        .max_by_key(|(v, f)| v.needed - f);
    if let Some((v, free)) = short {
        return SpaceCheck { needed: v.needed, free: Some(free), volume: v.volume.clone(), ok: false, critical: free < v.needed / 100 * 5 };
    }
    let first = needs.0.first();
    SpaceCheck {
        needed: first.map_or(0, |v| v.needed),
        free: first.and_then(|v| space.free_bytes(&v.dir)),
        volume: first.map(|v| v.volume.clone()).unwrap_or_default(),
        ok: true,
        critical: false,
    }
}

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

/// Un volumen imaginario de `limit` bytes que solo contiene lo que haya dentro de la carpeta consultada: lo que el e2e fija con
/// `VALI_E2E_FREE_BYTES` (solo en compilaciones de depuración) para probar el aviso de espacio sin montar un disco pequeño.
#[cfg(debug_assertions)]
pub struct QuotaSpace {
    pub limit: u64,
}

#[cfg(debug_assertions)]
fn dir_size(p: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(p) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

#[cfg(debug_assertions)]
impl Space for QuotaSpace {
    fn free_bytes(&self, dir: &Path) -> Option<u64> {
        // Solo cuenta lo que ya hay en la carpeta consultada (si todavía no existe, nada): no el resto del disco real.
        Some(self.limit.saturating_sub(dir_size(dir)))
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

    use crate::engine::MergeInput;
    use crate::merge::{Conflict, Layout};

    fn sized(path: &str, size: u64) -> MergeInput {
        let mut i = MergeInput::plain(path, None, 3);
        i.size = Some(size);
        i
    }

    fn req(dest: &Path, lots: Vec<Vec<MergeInput>>, originals: OriginalsMode, originals_dir: &str) -> MergeRequest {
        MergeRequest {
            lots: lots.into_iter().enumerate().map(|(k, inputs)| LotJob { n: k as u32 + 1, inputs, first: "a".into(), last: "z".into(), folder: String::new() }).collect(),
            dest: dest.to_path_buf(),
            template: "L{n}".into(),
            layout: Layout::Flat,
            conflict: Conflict::Rename,
            originals,
            originals_dir: originals_dir.into(),
            bookmarks: false,
            extras: Default::default(),
            run_id: None,
            post: Default::default(),
        }
    }

    #[test]
    fn required_bytes_adds_headroom_margin_and_reports() {
        let t = tempfile::tempdir().unwrap();
        let r = req(t.path(), vec![vec![sized("a.pdf", 100 * MB)], vec![sized("b.pdf", 100 * MB)]], OriginalsMode::Keep, "");
        let needs = required_bytes(&r, 150, 64 * MB);
        assert_eq!(needs.0.len(), 1);
        assert_eq!(needs.total(), 2 * 115 * MB + 64 * MB + 2 * MB);
    }

    #[test]
    fn a_chunked_lot_adds_the_largest_lot_for_the_intermediates() {
        let t = tempfile::tempdir().unwrap();
        // Dos documentos de 40 MB: 80 MB superan el tramo de 64 MB, así que el lote se une por tramos.
        let r = req(t.path(), vec![vec![sized("a.pdf", 40 * MB), sized("b.pdf", 40 * MB)]], OriginalsMode::Keep, "");
        assert_eq!(required_bytes(&r, 150, 64 * MB).total(), 92 * MB + 64 * MB + 2 * MB + 80 * MB);
        // Con tramos más grandes el mismo lote es de una pieza: sin intermedios.
        assert_eq!(required_bytes(&r, 150, 200 * MB).total(), 92 * MB + 64 * MB + 2 * MB);
    }

    #[test]
    fn copy_adds_the_originals_but_move_in_the_same_volume_adds_nothing() {
        let t = tempfile::tempdir().unwrap();
        let base = required_bytes(&req(t.path(), vec![vec![sized("a.pdf", 10 * MB)]], OriginalsMode::Keep, ""), 150, 64 * MB).total();
        let doc = t.path().join("a.pdf").to_string_lossy().into_owned();
        let copy = required_bytes(&req(t.path(), vec![vec![sized(&doc, 10 * MB)]], OriginalsMode::Copy, ""), 150, 64 * MB).total();
        assert_eq!(copy, base + 10 * MB);
        let mv = required_bytes(&req(t.path(), vec![vec![sized(&doc, 10 * MB)]], OriginalsMode::Move, ""), 150, 64 * MB).total();
        assert_eq!(mv, base, "mover dentro del mismo volumen no copia nada");
        // Un original en otro volumen (aquí, una unidad inexistente) sí cuenta con `mover`.
        let far = required_bytes(&req(t.path(), vec![vec![sized("Z:\\nada\\a.pdf", 10 * MB)]], OriginalsMode::Move, ""), 150, 64 * MB).total();
        assert_eq!(far, base + 10 * MB);
    }

    #[test]
    fn check_reports_the_volume_that_falls_short_and_the_critical_case() {
        let needs = Needs(vec![VolumeNeed { volume: "C:".into(), dir: PathBuf::from("x"), needed: 1000 }]);
        let ok = check(&FixedSpace(Some(1000)), &needs);
        assert!(ok.ok && !ok.critical);
        let short = check(&FixedSpace(Some(600)), &needs);
        assert_eq!((short.ok, short.critical, short.free, short.needed), (false, false, Some(600), 1000));
        let critical = check(&FixedSpace(Some(40)), &needs);
        assert_eq!((critical.ok, critical.critical), (false, true));
        let unknown = check(&FixedSpace(None), &needs);
        assert!(unknown.ok && unknown.free.is_none(), "no poder medir no bloquea");
    }

    #[test]
    fn lot_needs_scales_with_headroom() {
        assert_eq!(lot_needs(100 * MB), 115 * MB + 16 * MB);
        assert_eq!(lot_needs(0), 16 * MB);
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
